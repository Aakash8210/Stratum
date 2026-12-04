from typing import Annotated
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, Query, Request, status
from pymongo import DESCENDING
from pymongo.errors import DuplicateKeyError

from stratum.auth import AuthenticatedUser, get_current_user
from stratum.db import DatabaseManager
from stratum.errors import AppError
from stratum.models import utc_iso_now
from stratum.simulation import (
    SimulationConfig,
    SimulationValidationError,
    TopologySpec,
    validate_topology,
)
from stratum.version_models import (
    ARCHITECTURE_SCHEMA_VERSION,
    SCENARIO_SCHEMA_VERSION,
    ArchitectureCreate,
    ArchitectureFork,
    ArchitectureListOut,
    ArchitectureVersionOut,
    ScenarioCreate,
    ScenarioListOut,
    ScenarioVersionOut,
    compute_canonical_hash,
    doc_to_architecture,
    doc_to_scenario,
)

versions_router = APIRouter(prefix="/api/v1/projects/{project_id}", tags=["versions"])


def get_db(request: Request) -> DatabaseManager:
    return request.app.state.db


async def _require_project(
    db: DatabaseManager, project_id: UUID, owner_id: str | None = None
) -> None:
    filt: dict = {"_id": str(project_id)}
    if owner_id is not None:
        filt["ownerId"] = owner_id
    doc = await db.projects.find_one(filt, {"_id": 1})
    if doc is None:
        raise AppError(404, "project_not_found", "Project not found.")


def _validate_design_or_422(nodes: list, edges: list) -> None:
    node_ids = [n.id if hasattr(n, "id") else n["id"] for n in nodes]
    if len(node_ids) != len(set(node_ids)):
        raise AppError(422, "invalid_topology", "Duplicate node IDs are not allowed.")
    edge_ids = [e.id if hasattr(e, "id") else e["id"] for e in edges]
    if len(edge_ids) != len(set(edge_ids)):
        raise AppError(422, "invalid_topology", "Duplicate edge IDs are not allowed.")
    node_set = set(node_ids)
    for e in edges:
        src = e.source if hasattr(e, "source") else e["source"]
        tgt = e.target if hasattr(e, "target") else e["target"]
        if src not in node_set or tgt not in node_set:
            raise AppError(422, "invalid_topology", "Edge references unknown node.")
    if len(nodes) < 2 or len(edges) == 0:
        raise AppError(422, "invalid_topology", "Architecture must have at least two connected nodes.")


def _validate_topology_or_422(
    nodes: list,
    edges: list,
    request_timeout_s: float | None,
    failure_events: list | None = None,
) -> TopologySpec:
    topology = TopologySpec(nodes=nodes, edges=edges, request_timeout_s=request_timeout_s)
    try:
        validate_topology(
            topology,
            SimulationConfig(duration_s=1.0, seed=0, failure_events=failure_events or []),
        )
    except SimulationValidationError as exc:
        raise AppError(422, "invalid_topology", str(exc)) from exc
    return topology


async def _insert_architecture_version(
    db: DatabaseManager,
    project_id: UUID,
    name: str,
    description: str,
    nodes_dump: list[dict],
    edges_dump: list[dict],
    positions: dict[str, dict[str, float]],
    request_timeout_s: float | None,
    owner_id: str | None = None,
) -> ArchitectureVersionOut:
    input_hash = compute_canonical_hash(
        {
            "nodes": nodes_dump,
            "edges": edges_dump,
            "requestTimeoutS": request_timeout_s,
            "schemaVersion": ARCHITECTURE_SCHEMA_VERSION,
        }
    )

    for _ in range(5):
        latest = await db.architecture_versions.find_one(
            {"projectId": str(project_id)},
            {"version": 1},
            sort=[("version", DESCENDING)],
        )
        next_version = (latest["version"] + 1) if latest else 1
        doc = {
            "_id": str(uuid4()),
            "projectId": str(project_id),
            **({"ownerId": owner_id} if owner_id is not None else {}),
            "version": next_version,
            "name": name,
            "description": description,
            "nodes": nodes_dump,
            "edges": edges_dump,
            "positions": positions,
            "requestTimeoutS": request_timeout_s,
            "schemaVersion": ARCHITECTURE_SCHEMA_VERSION,
            "inputHash": input_hash,
            "createdAt": utc_iso_now(),
        }
        try:
            await db.architecture_versions.insert_one(doc)
            return doc_to_architecture(doc)
        except DuplicateKeyError:
            continue

    raise AppError(409, "version_conflict", "Concurrent architecture version creation conflict.")


@versions_router.post(
    "/architectures",
    status_code=status.HTTP_201_CREATED,
    response_model=ArchitectureVersionOut,
)
async def create_architecture_version(
    project_id: UUID,
    payload: ArchitectureCreate,
    request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
) -> ArchitectureVersionOut:
    db = get_db(request)
    await db.ensure_initialized()
    await _require_project(db, project_id, owner_id=user.user_id)
    _validate_design_or_422(payload.nodes, payload.edges)
    return await _insert_architecture_version(
        db,
        project_id,
        payload.name,
        payload.description,
        [n.model_dump() for n in payload.nodes],
        [e.model_dump() for e in payload.edges],
        payload.positions,
        payload.requestTimeoutS,
        owner_id=user.user_id,
    )


@versions_router.get("/architectures", response_model=ArchitectureListOut)
async def list_architecture_versions(
    project_id: UUID,
    request: Request,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    offset: Annotated[int, Query(ge=0, le=100_000)] = 0,
    user: AuthenticatedUser = Depends(get_current_user),
) -> ArchitectureListOut:
    db = get_db(request)
    await _require_project(db, project_id, owner_id=user.user_id)
    filt = {"projectId": str(project_id)}
    total = await db.architecture_versions.count_documents(filt)
    cursor = (
        db.architecture_versions.find(filt)
        .sort([("version", DESCENDING)])
        .skip(offset)
        .limit(limit)
    )
    items = [doc_to_architecture(doc) async for doc in cursor]
    return ArchitectureListOut(items=items, total=total, limit=limit, offset=offset)


@versions_router.get("/architectures/latest", response_model=ArchitectureVersionOut)
async def get_latest_architecture_version(
    project_id: UUID,
    request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
) -> ArchitectureVersionOut:
    db = get_db(request)
    await _require_project(db, project_id, owner_id=user.user_id)
    doc = await db.architecture_versions.find_one(
        {"projectId": str(project_id)},
        sort=[("version", DESCENDING)],
    )
    if doc is None:
        raise AppError(404, "architecture_version_not_found", "No architecture versions found.")
    return doc_to_architecture(doc)


@versions_router.get("/architectures/{version_id}", response_model=ArchitectureVersionOut)
async def get_architecture_version(
    project_id: UUID,
    version_id: UUID,
    request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
) -> ArchitectureVersionOut:
    db = get_db(request)
    await _require_project(db, project_id, owner_id=user.user_id)
    doc = await db.architecture_versions.find_one(
        {"_id": str(version_id), "projectId": str(project_id)}
    )
    if doc is None:
        raise AppError(404, "architecture_version_not_found", "Architecture version not found.")
    return doc_to_architecture(doc)


@versions_router.post(
    "/architectures/{version_id}/fork",
    status_code=status.HTTP_201_CREATED,
    response_model=ArchitectureVersionOut,
)
async def fork_architecture_version(
    project_id: UUID,
    version_id: UUID,
    payload: ArchitectureFork,
    request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
) -> ArchitectureVersionOut:
    db = get_db(request)
    await db.ensure_initialized()
    await _require_project(db, project_id, owner_id=user.user_id)
    base = await db.architecture_versions.find_one(
        {"_id": str(version_id), "projectId": str(project_id)}
    )
    if base is None:
        raise AppError(404, "architecture_version_not_found", "Architecture version not found.")

    nodes = [n.model_dump() for n in payload.nodes] if payload.nodes is not None else base["nodes"]
    edges = [e.model_dump() for e in payload.edges] if payload.edges is not None else base["edges"]
    positions = payload.positions if payload.positions is not None else base.get("positions", {})
    timeout = (
        payload.requestTimeoutS
        if payload.requestTimeoutS is not None
        else base.get("requestTimeoutS")
    )
    _validate_design_or_422(nodes, edges)
    name = payload.name if payload.name is not None else base["name"]
    description = payload.description if payload.description is not None else base.get("description", "")
    return await _insert_architecture_version(
        db, project_id, name, description, nodes, edges, positions, timeout, owner_id=user.user_id
    )


@versions_router.post(
    "/scenarios",
    status_code=status.HTTP_201_CREATED,
    response_model=ScenarioVersionOut,
)
async def create_scenario_version(
    project_id: UUID,
    payload: ScenarioCreate,
    request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
) -> ScenarioVersionOut:
    db = get_db(request)
    await db.ensure_initialized()
    await _require_project(db, project_id, owner_id=user.user_id)

    arch = await db.architecture_versions.find_one(
        {"_id": str(payload.architectureVersionId), "projectId": str(project_id)}
    )
    if arch is None:
        raise AppError(404, "architecture_version_not_found", "Architecture version not found.")

    nodes = [dict(n) for n in arch["nodes"]]
    if payload.rateRpsOverride is not None:
        for n in nodes:
            if n.get("type") == "traffic_source":
                n["rate_rps"] = payload.rateRpsOverride

    timeout = (
        payload.requestTimeoutSOverride
        if payload.requestTimeoutSOverride is not None
        else arch.get("requestTimeoutS")
    )
    _validate_topology_or_422(nodes, arch["edges"], timeout, payload.failureEvents)

    failure_events_dump = [fe.model_dump() for fe in payload.failureEvents]
    scenario_id = str(payload.scenarioId or uuid4())
    input_hash = compute_canonical_hash(
        {
            "architectureInputHash": arch["inputHash"],
            "durationS": payload.durationS,
            "warmupS": payload.warmupS,
            "drainS": payload.drainS,
            "seed": payload.seed,
            "rateRpsOverride": payload.rateRpsOverride,
            "requestTimeoutSOverride": payload.requestTimeoutSOverride,
            "failureEvents": failure_events_dump,
            "schemaVersion": SCENARIO_SCHEMA_VERSION,
        }
    )

    for _ in range(5):
        latest = await db.scenario_versions.find_one(
            {"projectId": str(project_id), "scenarioId": scenario_id},
            {"version": 1},
            sort=[("version", DESCENDING)],
        )
        next_version = (latest["version"] + 1) if latest else 1
        doc = {
            "_id": str(uuid4()),
            "projectId": str(project_id),
            "ownerId": user.user_id,
            "architectureVersionId": str(payload.architectureVersionId),
            "scenarioId": scenario_id,
            "version": next_version,
            "name": payload.name,
            "durationS": payload.durationS,
            "warmupS": payload.warmupS,
            "drainS": payload.drainS,
            "seed": payload.seed,
            "rateRpsOverride": payload.rateRpsOverride,
            "requestTimeoutSOverride": payload.requestTimeoutSOverride,
            "failureEvents": failure_events_dump,
            "schemaVersion": SCENARIO_SCHEMA_VERSION,
            "inputHash": input_hash,
            "createdAt": utc_iso_now(),
        }
        try:
            await db.scenario_versions.insert_one(doc)
            return doc_to_scenario(doc)
        except DuplicateKeyError:
            continue

    raise AppError(409, "version_conflict", "Concurrent scenario version creation conflict.")


@versions_router.get("/scenarios", response_model=ScenarioListOut)
async def list_scenario_versions(
    project_id: UUID,
    request: Request,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    offset: Annotated[int, Query(ge=0, le=100_000)] = 0,
    user: AuthenticatedUser = Depends(get_current_user),
) -> ScenarioListOut:
    db = get_db(request)
    await _require_project(db, project_id, owner_id=user.user_id)
    filt = {"projectId": str(project_id)}
    total = await db.scenario_versions.count_documents(filt)
    cursor = (
        db.scenario_versions.find(filt)
        .sort([("createdAt", DESCENDING)])
        .skip(offset)
        .limit(limit)
    )
    items = [doc_to_scenario(doc) async for doc in cursor]
    return ScenarioListOut(items=items, total=total, limit=limit, offset=offset)


@versions_router.get("/scenarios/{scenario_version_id}", response_model=ScenarioVersionOut)
async def get_scenario_version(
    project_id: UUID,
    scenario_version_id: UUID,
    request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
) -> ScenarioVersionOut:
    db = get_db(request)
    await _require_project(db, project_id, owner_id=user.user_id)
    doc = await db.scenario_versions.find_one(
        {"_id": str(scenario_version_id), "projectId": str(project_id)}
    )
    if doc is None:
        raise AppError(404, "scenario_version_not_found", "Scenario version not found.")
    return doc_to_scenario(doc)
