from uuid import UUID

from fastapi import APIRouter, Depends, Request, Response, status
from pydantic import BaseModel, ConfigDict, Field
from pymongo import DESCENDING

from stratum.auth import AuthenticatedUser, get_current_user
from stratum.db import DatabaseManager
from stratum.errors import AppError
from stratum.models import utc_iso_now
from stratum.version_routes import _require_project

draft_router = APIRouter(prefix="/api/v1", tags=["drafts"])


class DraftUpsert(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(default="Untitled Architecture", min_length=1, max_length=120)
    description: str = Field(default="", max_length=2000)
    nodes: list[dict] = Field(default_factory=list, max_length=60)
    edges: list[dict] = Field(default_factory=list, max_length=120)
    positions: dict[str, dict[str, float]] = Field(default_factory=dict)
    requestTimeoutS: float | None = Field(default=None, gt=0)
    baseVersionId: str | None = Field(default=None, max_length=64)
    expectedRevision: int | None = Field(default=None, ge=0)


def _draft_out(doc: dict) -> dict:
    return {
        "projectId": doc["projectId"],
        "ownerId": doc["ownerId"],
        "name": doc.get("name", "Untitled Architecture"),
        "description": doc.get("description", ""),
        "nodes": doc.get("nodes", []),
        "edges": doc.get("edges", []),
        "positions": doc.get("positions", {}),
        "requestTimeoutS": doc.get("requestTimeoutS"),
        "baseVersionId": doc.get("baseVersionId"),
        "revision": doc["revision"],
        "updatedAt": doc["updatedAt"],
    }


@draft_router.get("/projects/{project_id}/draft")
async def get_project_draft(
    project_id: UUID,
    request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
) -> dict:
    db: DatabaseManager = request.app.state.db
    await db.ensure_initialized()
    await _require_project(db, project_id, owner_id=user.user_id)
    doc = await db.architecture_drafts.find_one(
        {"projectId": str(project_id), "ownerId": user.user_id}
    )
    return {"draft": _draft_out(doc) if doc else None}


@draft_router.put("/projects/{project_id}/draft")
async def upsert_project_draft(
    project_id: UUID,
    payload: DraftUpsert,
    request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
) -> dict:
    db: DatabaseManager = request.app.state.db
    await db.ensure_initialized()
    await _require_project(db, project_id, owner_id=user.user_id)

    filt = {"projectId": str(project_id), "ownerId": user.user_id}
    existing = await db.architecture_drafts.find_one(filt)
    now = utc_iso_now()

    if existing is not None:
        if payload.expectedRevision is not None and existing["revision"] != payload.expectedRevision:
            raise AppError(
                409,
                "draft_conflict",
                "Architecture draft was updated in another session.",
                {
                    "serverRevision": existing["revision"],
                    "serverUpdatedAt": existing["updatedAt"],
                },
            )
        new_rev = existing["revision"] + 1
        updated = await db.architecture_drafts.find_one_and_update(
            {**filt, "revision": existing["revision"]},
            {
                "$set": {
                    "name": payload.name.strip() or "Untitled Architecture",
                    "description": payload.description,
                    "nodes": payload.nodes,
                    "edges": payload.edges,
                    "positions": payload.positions,
                    "requestTimeoutS": payload.requestTimeoutS,
                    "baseVersionId": payload.baseVersionId,
                    "revision": new_rev,
                    "updatedAt": now,
                }
            },
            return_document=True,
        )
        if updated is None:
            raise AppError(409, "draft_conflict", "Concurrent draft update conflict.")
        return {"draft": _draft_out(updated)}

    if payload.expectedRevision is not None and payload.expectedRevision > 0:
        raise AppError(409, "draft_conflict", "Expected draft revision does not exist.")

    doc = {
        "_id": f"{project_id}:{user.user_id}",
        "projectId": str(project_id),
        "ownerId": user.user_id,
        "name": payload.name.strip() or "Untitled Architecture",
        "description": payload.description,
        "nodes": payload.nodes,
        "edges": payload.edges,
        "positions": payload.positions,
        "requestTimeoutS": payload.requestTimeoutS,
        "baseVersionId": payload.baseVersionId,
        "revision": 1,
        "updatedAt": now,
    }
    await db.architecture_drafts.insert_one(doc)
    return {"draft": _draft_out(doc)}


@draft_router.delete("/projects/{project_id}/draft", status_code=status.HTTP_204_NO_CONTENT)
async def delete_project_draft(
    project_id: UUID,
    request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
) -> Response:
    db: DatabaseManager = request.app.state.db
    await db.ensure_initialized()
    await _require_project(db, project_id, owner_id=user.user_id)
    await db.architecture_drafts.delete_one({"projectId": str(project_id), "ownerId": user.user_id})
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@draft_router.get("/dashboard/summary")
async def get_dashboard_summary(
    request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
) -> dict:
    db: DatabaseManager = request.app.state.db
    await db.ensure_initialized()

    proj_cursor = (
        db.projects.find({"ownerId": user.user_id}).sort([("updatedAt", DESCENDING)]).limit(12)
    )
    projects = [
        {
            "id": p["_id"],
            "name": p["name"],
            "description": p.get("description", ""),
            "updatedAt": p["updatedAt"],
        }
        async for p in proj_cursor
    ]

    arch_cursor = (
        db.architecture_versions.find({"ownerId": user.user_id})
        .sort([("createdAt", DESCENDING)])
        .limit(6)
    )
    architectures = [
        {
            "id": a["_id"],
            "projectId": a["projectId"],
            "version": a["version"],
            "name": a["name"],
            "nodeCount": len(a.get("nodes", [])),
            "createdAt": a["createdAt"],
        }
        async for a in arch_cursor
    ]

    exp_cursor = (
        db.experiments.find({"ownerId": user.user_id}).sort([("createdAt", DESCENDING)]).limit(6)
    )
    experiments = [
        {
            "id": e["_id"],
            "projectId": e["projectId"],
            "status": e["status"],
            "seed": e.get("seed"),
            "createdAt": e["createdAt"],
        }
        async for e in exp_cursor
    ]

    draft_cursor = (
        db.architecture_drafts.find({"ownerId": user.user_id})
        .sort([("updatedAt", DESCENDING)])
        .limit(6)
    )
    drafts = [_draft_out(d) async for d in draft_cursor]

    return {
        "projects": projects,
        "recentArchitectures": architectures,
        "recentExperiments": experiments,
        "activeDrafts": drafts,
    }
