from datetime import datetime
from typing import Literal
from uuid import UUID, uuid4

from bson import Decimal128, ObjectId
from fastapi import APIRouter, Depends, Query, Request, Response, status
from pydantic import BaseModel, ConfigDict, Field
from pymongo import DESCENDING

from stratum.auth import (
    AuthenticatedUser,
    atomic_quota_reservation,
    get_current_user,
    user_quota_lock,
)
from stratum.db import DatabaseManager
from stratum.errors import AppError
from stratum.models import utc_iso_now
from stratum.reporting import (
    compare_experiments,
    export_report_csv,
    export_report_html,
    export_report_json,
)
from stratum.version_routes import _require_project

report_router = APIRouter(prefix="/api/v1/projects/{project_id}", tags=["reports"])


def _clean_bson(val: object) -> object:
    if isinstance(val, Decimal128):
        return str(val.to_decimal())
    if isinstance(val, ObjectId):
        return str(val)
    if isinstance(val, datetime):
        return val.isoformat()
    if isinstance(val, dict):
        return {k: _clean_bson(v) for k, v in val.items()}
    if isinstance(val, list):
        return [_clean_bson(v) for v in val]
    return val


def _to_api_doc(doc: dict) -> dict:
    cleaned = _clean_bson(doc)
    assert isinstance(cleaned, dict)
    return {"id": cleaned["_id"], **{k: v for k, v in cleaned.items() if k != "_id"}}


class ComparisonCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    baselineExperimentId: UUID
    candidateExperimentId: UUID
    name: str | None = Field(default=None, max_length=120)


class ReportCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    experimentId: UUID
    title: str | None = Field(default=None, max_length=120)
    comparisonId: UUID | None = None


@report_router.post("/comparisons", status_code=status.HTTP_201_CREATED)
async def create_comparison(
    project_id: UUID,
    payload: ComparisonCreate,
    request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
) -> dict:
    db: DatabaseManager = request.app.state.db
    await db.ensure_initialized()
    await _require_project(db, project_id, owner_id=user.user_id)

    base_exp = await db.experiments.find_one(
        {"_id": str(payload.baselineExperimentId), "projectId": str(project_id)}
    )
    cand_exp = await db.experiments.find_one(
        {"_id": str(payload.candidateExperimentId), "projectId": str(project_id)}
    )
    if base_exp is None or cand_exp is None:
        raise AppError(404, "experiment_not_found", "Baseline or candidate experiment not found.")

    base_res = await db.simulation_results.find_one({"experimentId": base_exp["_id"]})
    cand_res = await db.simulation_results.find_one({"experimentId": cand_exp["_id"]})
    if base_res is None or cand_res is None:
        raise AppError(
            400,
            "experiment_not_completed",
            "Both baseline and candidate experiments must have completed results.",
        )

    base_res_c = _clean_bson(base_res)
    cand_res_c = _clean_bson(cand_res)
    assert isinstance(base_res_c, dict) and isinstance(cand_res_c, dict)

    cmp_data = compare_experiments(base_exp, base_res_c, cand_exp, cand_res_c)
    doc = {
        "_id": str(uuid4()),
        "projectId": str(project_id),
        "ownerId": user.user_id,
        "name": payload.name or f"{base_exp['_id'][:8]} vs {cand_exp['_id'][:8]}",
        "createdAt": utc_iso_now(),
        **cmp_data,
    }
    await db.comparisons.insert_one(doc)
    return _to_api_doc(doc)


@report_router.get("/comparisons")
async def list_comparisons(
    project_id: UUID,
    request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
) -> dict:
    db: DatabaseManager = request.app.state.db
    await db.ensure_initialized()
    await _require_project(db, project_id, owner_id=user.user_id)
    cursor = (
        db.comparisons.find({"projectId": str(project_id)})
        .sort([("createdAt", DESCENDING)])
        .limit(50)
    )
    return {"items": [_to_api_doc(d) async for d in cursor]}


@report_router.post("/reports", status_code=status.HTTP_201_CREATED)
async def create_report(
    project_id: UUID,
    payload: ReportCreate,
    request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
) -> dict:
    db: DatabaseManager = request.app.state.db
    await db.ensure_initialized()
    await _require_project(db, project_id, owner_id=user.user_id)
    if await db.reports.count_documents({"ownerId": user.user_id}) >= db.settings.max_reports_per_user:
        raise AppError(429, "quota_exceeded", "Maximum reports per user reached.")
    proj = await db.projects.find_one({"_id": str(project_id)})
    assert proj is not None

    exp = await db.experiments.find_one(
        {"_id": str(payload.experimentId), "projectId": str(project_id)}
    )
    if exp is None:
        raise AppError(404, "experiment_not_found", "Experiment not found.")

    res = await db.simulation_results.find_one({"experimentId": exp["_id"]})
    if res is None:
        raise AppError(400, "experiment_not_completed", "Experiment has no completed result.")

    arch = await db.architecture_versions.find_one({"_id": exp["architectureVersionId"]})
    scen = await db.scenario_versions.find_one({"_id": exp["scenarioVersionId"]})

    comparison_doc = None
    if payload.comparisonId is not None:
        comparison_doc = await db.comparisons.find_one(
            {"_id": str(payload.comparisonId), "projectId": str(project_id)}
        )

    created_at = utc_iso_now()
    report_id = str(uuid4())
    report_payload = {
        "id": report_id,
        "title": payload.title or f"Report — {proj['name']} ({exp['_id'][:8]})",
        "createdAt": created_at,
        "project": {"id": proj["_id"], "name": proj["name"]},
        "architecture": {
            "id": arch["_id"] if arch else exp["architectureVersionId"],
            "version": arch.get("version") if arch else None,
            "name": arch.get("name", "") if arch else "",
            "nodes": arch.get("nodes", []) if arch else [],
            "edges": arch.get("edges", []) if arch else [],
        },
        "scenario": {
            "id": scen["_id"] if scen else exp["scenarioVersionId"],
            "name": scen.get("name", "") if scen else "",
            "config": _clean_bson(exp.get("inputSnapshot", {}).get("config", {})),
        },
        "experiment": {
            "id": exp["_id"],
            "seed": exp.get("seed"),
            "engineVersion": exp.get("engineVersion", "0.1.0"),
            "inputHash": exp.get("inputHash", ""),
        },
        "result": _clean_bson(res),
        "comparison": _to_api_doc(comparison_doc) if comparison_doc else None,
    }

    doc = {
        "_id": report_id,
        "projectId": str(project_id),
        "ownerId": user.user_id,
        "experimentId": exp["_id"],
        "title": report_payload["title"],
        "createdAt": created_at,
        "payload": report_payload,
    }
    async with user_quota_lock(request, user.user_id):
        async with atomic_quota_reservation(
            db,
            owner_id=user.user_id,
            resource="reports",
            target_collection=db.reports,
            quota_filter={"ownerId": user.user_id},
            limit=db.settings.max_reports_per_user,
            message="Maximum reports per user reached.",
        ):
            await db.reports.insert_one(doc)
    return _to_api_doc(doc)


@report_router.get("/reports")
async def list_reports(
    project_id: UUID,
    request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
) -> dict:
    db: DatabaseManager = request.app.state.db
    await db.ensure_initialized()
    await _require_project(db, project_id, owner_id=user.user_id)
    cursor = (
        db.reports.find({"projectId": str(project_id)})
        .sort([("createdAt", DESCENDING)])
        .limit(50)
    )
    return {"items": [_to_api_doc(d) async for d in cursor]}


@report_router.get("/reports/{report_id}/export")
async def export_report(
    project_id: UUID,
    report_id: UUID,
    request: Request,
    format: Literal["json", "csv", "html"] = Query(default="json"),
    user: AuthenticatedUser = Depends(get_current_user),
) -> Response:
    db: DatabaseManager = request.app.state.db
    await db.ensure_initialized()
    await _require_project(db, project_id, owner_id=user.user_id)
    doc = await db.reports.find_one({"_id": str(report_id), "projectId": str(project_id)})
    if doc is None:
        raise AppError(404, "report_not_found", "Report not found.")

    payload = _clean_bson(doc["payload"])
    assert isinstance(payload, dict)

    if format == "json":
        return Response(
            content=export_report_json(payload),
            media_type="application/json",
            headers={"Content-Disposition": f'attachment; filename="stratum-report-{str(report_id)[:8]}.json"'},
        )
    if format == "csv":
        return Response(
            content=export_report_csv(payload),
            media_type="text/csv; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="stratum-report-{str(report_id)[:8]}.csv"'},
        )
    return Response(
        content=export_report_html(payload),
        media_type="text/html; charset=utf-8",
        headers={
            "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
        },
    )
