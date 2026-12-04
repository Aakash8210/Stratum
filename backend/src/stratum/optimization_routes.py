import asyncio
from decimal import Decimal
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, Request, status
from pydantic import BaseModel, ConfigDict, Field
from pymongo import DESCENDING

from stratum.auth import AuthenticatedUser, get_current_user
from stratum.db import DatabaseManager
from stratum.errors import AppError
from stratum.models import utc_iso_now
from stratum.optimization import OptimizationConstraints, run_optimization_study
from stratum.pricing_routes import doc_to_pricing_spec, ensure_default_catalog
from stratum.simulation import SimulationConfig, TopologySpec
from stratum.version_routes import _insert_architecture_version, _require_project

optimization_router = APIRouter(
    prefix="/api/v1/projects/{project_id}/optimizations", tags=["optimization"]
)


class OptimizationStudyCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    architectureVersionId: UUID
    scenarioVersionId: UUID
    pricingCatalogId: str = Field(default="default-illustrative-v1", min_length=1, max_length=64)
    maxMonthlyCost: Decimal | None = Field(default=None, gt=Decimal("0"))
    maxP95LatencyS: float | None = Field(default=None, gt=0.0)
    minThroughputRps: float | None = Field(default=None, gt=0.0)
    minSuccessRate: float | None = Field(default=None, gt=0.0, le=1.0)
    screeningSeeds: int = Field(default=3, ge=1, le=10)
    validationSeeds: int = Field(default=20, ge=3, le=50)
    maxCandidates: int = Field(default=24, ge=2, le=60)


@optimization_router.post("", status_code=status.HTTP_201_CREATED)
async def create_optimization_study(
    project_id: UUID,
    payload: OptimizationStudyCreate,
    request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
) -> dict:
    db: DatabaseManager = request.app.state.db
    await db.ensure_initialized()
    if 0 < db.settings.memory_limit_mb <= 512:
        total_evals = payload.maxCandidates * payload.screeningSeeds + payload.validationSeeds
        if total_evals > 250:
            raise AppError(
                422,
                "workload_too_large",
                "Optimization sweep exceeds 512 MB deployment memory budget; reduce maxCandidates, screeningSeeds, or validationSeeds.",
            )
    await _require_project(db, project_id, owner_id=user.user_id)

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

    await ensure_default_catalog(db)
    cat_doc = await db.pricing_catalogs.find_one(
        {"catalogId": payload.pricingCatalogId}, sort=[("version", DESCENDING)]
    )
    if cat_doc is None:
        raise AppError(404, "pricing_catalog_not_found", "Pricing catalog not found.")
    catalog = doc_to_pricing_spec(cat_doc)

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

    topology = TopologySpec.model_validate(
        {"nodes": nodes, "edges": arch["edges"], "request_timeout_s": timeout}
    )
    sim_cfg = SimulationConfig(
        duration_s=scen["durationS"],
        warmup_s=scen.get("warmupS", 0.0),
        drain_s=scen.get("drainS", 0.0),
        seed=scen["seed"],
        failure_events=scen.get("failureEvents", []),
    )
    constraints = OptimizationConstraints(
        max_monthly_cost=payload.maxMonthlyCost,
        max_p95_latency_s=payload.maxP95LatencyS,
        min_throughput_rps=payload.minThroughputRps,
        min_success_rate=payload.minSuccessRate,
        screening_seeds=payload.screeningSeeds,
        validation_seeds=payload.validationSeeds,
        max_candidates=payload.maxCandidates,
        base_seed=scen["seed"] + 5000,
    )

    result = await asyncio.to_thread(run_optimization_study, topology, sim_cfg, catalog, constraints)

    doc = {
        "_id": str(uuid4()),
        "projectId": str(project_id),
        "ownerId": user.user_id,
        "architectureVersionId": str(payload.architectureVersionId),
        "scenarioVersionId": str(payload.scenarioVersionId),
        "pricingCatalogId": payload.pricingCatalogId,
        "constraints": constraints.model_dump(mode="json"),
        "positions": arch.get("positions", {}),
        **result.model_dump(mode="json"),
        "createdAt": utc_iso_now(),
    }
    await db.optimization_studies.insert_one(doc)
    return {"id": doc["_id"], **{k: v for k, v in doc.items() if k != "_id"}}


@optimization_router.get("")
async def list_optimization_studies(
    project_id: UUID,
    request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
) -> dict:
    db: DatabaseManager = request.app.state.db
    await _require_project(db, project_id, owner_id=user.user_id)
    cursor = (
        db.optimization_studies.find({"projectId": str(project_id)})
        .sort([("createdAt", DESCENDING)])
        .limit(25)
    )
    items = [{"id": d["_id"], **{k: v for k, v in d.items() if k != "_id"}} async for d in cursor]
    return {"items": items}


@optimization_router.post("/{study_id}/save-version", status_code=status.HTTP_201_CREATED)
async def save_recommended_as_new_version(
    project_id: UUID,
    study_id: UUID,
    request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
) -> dict:
    db: DatabaseManager = request.app.state.db
    await db.ensure_initialized()
    await _require_project(db, project_id, owner_id=user.user_id)
    study = await db.optimization_studies.find_one(
        {"_id": str(study_id), "projectId": str(project_id)}
    )
    if study is None:
        raise AppError(404, "optimization_study_not_found", "Optimization study not found.")
    rec_topo = study.get("recommended_topology")
    if not rec_topo:
        raise AppError(422, "no_recommendation", "Study has no recommended topology to save.")

    saved = await _insert_architecture_version(
        db,
        project_id,
        name=f"Optimized ({study['_id'][:8]})",
        description=study.get("rationale", ""),
        nodes_dump=rec_topo["nodes"],
        edges_dump=rec_topo["edges"],
        positions=study.get("positions", {}),
        request_timeout_s=rec_topo.get("request_timeout_s"),
        owner_id=user.user_id,
    )
    return saved.model_dump(mode="json")
