import platform
import sys
from typing import Annotated
from uuid import UUID, uuid4

from fastapi import APIRouter, Header, Query, Request, status
from pymongo import DESCENDING, ReturnDocument

from infrasim.db import DatabaseManager
from infrasim.errors import AppError
from infrasim.job_models import (
    EXPERIMENT_SCHEMA_VERSION,
    ExperimentCreate,
    ExperimentDetailOut,
    ExperimentListOut,
    ExperimentSubmissionOut,
    JobOut,
    doc_to_experiment,
    doc_to_job,
)
from infrasim.job_queue import MAX_QUEUE_DEPTH, utc_now
from infrasim.simulation import ENGINE_VERSION
from infrasim.version_models import compute_canonical_hash

experiments_router = APIRouter(prefix="/api/v1/projects/{project_id}/experiments", tags=["experiments"])
jobs_router = APIRouter(prefix="/api/v1/jobs", tags=["jobs"])


def get_db(request: Request) -> DatabaseManager:
    return request.app.state.db


async def _require_project(db: DatabaseManager, project_id: UUID) -> None:
    doc = await db.projects.find_one({"_id": str(project_id)}, {"_id": 1})
    if doc is None:
        raise AppError(404, "project_not_found", "Project not found.")


@experiments_router.post(
    "",
    status_code=status.HTTP_202_ACCEPTED,
    response_model=ExperimentSubmissionOut,
)
async def submit_experiment(
    project_id: UUID,
    payload: ExperimentCreate,
    request: Request,
    idempotency_key_header: Annotated[str | None, Header(alias="Idempotency-Key")] = None,
) -> ExperimentSubmissionOut:
    db = get_db(request)
    await db.ensure_initialized()
    await _require_project(db, project_id)

    idem_key = payload.idempotencyKey or idempotency_key_header
    if idem_key:
        existing_job = await db.jobs.find_one({"idempotencyKey": idem_key})
        if existing_job is not None:
            if existing_job["projectId"] != str(project_id):
                raise AppError(409, "idempotency_conflict", "Idempotency key belongs to another project.")
            existing_exp = await db.experiments.find_one({"_id": existing_job["experimentId"]})
            if existing_exp is not None:
                return ExperimentSubmissionOut(
                    experiment=doc_to_experiment(existing_exp),
                    job=doc_to_job(existing_job),
                )

    active_count = await db.jobs.count_documents(
        {"status": {"$in": ["queued", "running", "cancellation_requested"]}}
    )
    if active_count >= MAX_QUEUE_DEPTH:
        raise AppError(429, "queue_full", "Simulation job queue is at capacity.")

    arch = await db.architecture_versions.find_one(
        {"_id": str(payload.architectureVersionId), "projectId": str(project_id)}
    )
    if arch is None:
        raise AppError(404, "architecture_version_not_found", "Architecture version not found.")

    scen = await db.scenario_versions.find_one(
        {"_id": str(payload.scenarioVersionId), "projectId": str(project_id)}
    )
    if scen is None:
        raise AppError(404, "scenario_version_not_found", "Scenario version not found.")

    if scen["architectureVersionId"] != arch["_id"]:
        raise AppError(
            422,
            "incompatible_versions",
            "Scenario version does not reference the specified architecture version.",
        )

    nodes = [dict(n) for n in arch["nodes"]]
    if scen.get("rateRpsOverride") is not None:
        for n in nodes:
            if n.get("type") == "traffic_source":
                n["rate_rps"] = scen["rateRpsOverride"]

    timeout = (
        scen["requestTimeoutSOverride"]
        if scen.get("requestTimeoutSOverride") is not None
        else arch.get("requestTimeoutS")
    )

    topology_snapshot = {
        "nodes": nodes,
        "edges": arch["edges"],
        "request_timeout_s": timeout,
    }
    config_snapshot = {
        "duration_s": scen["durationS"],
        "warmup_s": scen.get("warmupS", 0.0),
        "drain_s": scen.get("drainS", 0.0),
        "seed": scen["seed"],
    }
    input_hash = compute_canonical_hash(
        {
            "topology": topology_snapshot,
            "config": config_snapshot,
            "engineVersion": ENGINE_VERSION,
            "schemaVersion": EXPERIMENT_SCHEMA_VERSION,
        }
    )

    now = utc_now()
    exp_id = str(uuid4())
    job_id = str(uuid4())

    exp_doc = {
        "_id": exp_id,
        "projectId": str(project_id),
        "architectureVersionId": arch["_id"],
        "scenarioVersionId": scen["_id"],
        "inputSnapshot": {
            "topology": topology_snapshot,
            "config": config_snapshot,
            "architectureInputHash": arch["inputHash"],
            "scenarioInputHash": scen["inputHash"],
        },
        "inputHash": input_hash,
        "seed": scen["seed"],
        "engineVersion": ENGINE_VERSION,
        "schemaVersion": EXPERIMENT_SCHEMA_VERSION,
        "environment": {
            "python": sys.version.split()[0],
            "platform": platform.machine(),
        },
        "status": "queued",
        "jobId": job_id,
        "resultId": None,
        "error": None,
        "createdAt": now,
        "updatedAt": now,
    }

    job_doc = {
        "_id": job_id,
        "experimentId": exp_id,
        "projectId": str(project_id),
        "status": "queued",
        "priority": payload.priority,
        "attemptCount": 0,
        "maxRetries": 2,
        "currentAttemptId": None,
        "workerId": None,
        "fencingToken": None,
        "leaseExpiresAt": None,
        "heartbeatAt": None,
        "error": None,
        "createdAt": now,
        "updatedAt": now,
    }
    if idem_key:
        job_doc["idempotencyKey"] = idem_key

    await db.experiments.insert_one(exp_doc)
    await db.jobs.insert_one(job_doc)

    return ExperimentSubmissionOut(
        experiment=doc_to_experiment(exp_doc),
        job=doc_to_job(job_doc),
    )


@experiments_router.get("", response_model=ExperimentListOut)
async def list_experiments(
    project_id: UUID,
    request: Request,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    offset: Annotated[int, Query(ge=0, le=100_000)] = 0,
) -> ExperimentListOut:
    db = get_db(request)
    await _require_project(db, project_id)
    filt = {"projectId": str(project_id)}
    total = await db.experiments.count_documents(filt)
    cursor = (
        db.experiments.find(filt)
        .sort([("createdAt", DESCENDING)])
        .skip(offset)
        .limit(limit)
    )
    items = [doc_to_experiment(doc) async for doc in cursor]
    return ExperimentListOut(items=items, total=total, limit=limit, offset=offset)


@experiments_router.get("/{experiment_id}", response_model=ExperimentDetailOut)
async def get_experiment(
    project_id: UUID, experiment_id: UUID, request: Request
) -> ExperimentDetailOut:
    db = get_db(request)
    await _require_project(db, project_id)
    exp = await db.experiments.find_one({"_id": str(experiment_id), "projectId": str(project_id)})
    if exp is None:
        raise AppError(404, "experiment_not_found", "Experiment not found.")
    job = await db.jobs.find_one({"_id": exp["jobId"]})
    result = None
    if exp.get("resultId"):
        res_doc = await db.simulation_results.find_one({"_id": exp["resultId"]})
        if res_doc:
            result = res_doc["metrics"]
    return ExperimentDetailOut(
        experiment=doc_to_experiment(exp),
        job=doc_to_job(job) if job else None,
        result=result,
    )


@experiments_router.post("/{experiment_id}/cancel", response_model=JobOut)
async def cancel_experiment(
    project_id: UUID, experiment_id: UUID, request: Request
) -> JobOut:
    db = get_db(request)
    await _require_project(db, project_id)
    exp = await db.experiments.find_one({"_id": str(experiment_id), "projectId": str(project_id)})
    if exp is None:
        raise AppError(404, "experiment_not_found", "Experiment not found.")

    now = utc_now()
    job = await db.jobs.find_one_and_update(
        {"_id": exp["jobId"], "status": "queued"},
        {
            "$set": {
                "status": "cancelled",
                "error": {"code": "cancelled", "message": "Cancelled before execution."},
                "updatedAt": now,
            }
        },
        return_document=ReturnDocument.AFTER,
    )
    if job is not None:
        await db.experiments.update_one(
            {"_id": exp["_id"]},
            {
                "$set": {
                    "status": "cancelled",
                    "error": {"code": "cancelled", "message": "Cancelled before execution."},
                    "updatedAt": now,
                }
            },
        )
        return doc_to_job(job)

    job = await db.jobs.find_one_and_update(
        {"_id": exp["jobId"], "status": "running"},
        {"$set": {"status": "cancellation_requested", "updatedAt": now}},
        return_document=ReturnDocument.AFTER,
    )
    if job is not None:
        await db.experiments.update_one(
            {"_id": exp["_id"]},
            {"$set": {"status": "cancellation_requested", "updatedAt": now}},
        )
        return doc_to_job(job)

    existing_job = await db.jobs.find_one({"_id": exp["jobId"]})
    if existing_job is None:
        raise AppError(404, "job_not_found", "Job not found.")
    return doc_to_job(existing_job)


@jobs_router.get("/{job_id}", response_model=JobOut)
async def get_job(job_id: UUID, request: Request) -> JobOut:
    db = get_db(request)
    doc = await db.jobs.find_one({"_id": str(job_id)})
    if doc is None:
        raise AppError(404, "job_not_found", "Job not found.")
    return doc_to_job(doc)
