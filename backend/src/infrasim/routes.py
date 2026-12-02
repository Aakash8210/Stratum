from typing import Annotated
from uuid import UUID, uuid4

from fastapi import APIRouter, Query, Request, Response, status
from pymongo import DESCENDING, ReturnDocument

from infrasim.db import DatabaseManager
from infrasim.errors import AppError
from infrasim.models import (
    ProjectCreate,
    ProjectListOut,
    ProjectOut,
    ProjectRename,
    doc_to_project,
    utc_iso_now,
)

health_router = APIRouter(tags=["health"])
projects_router = APIRouter(prefix="/api/v1/projects", tags=["projects"])


def get_db(request: Request) -> DatabaseManager:
    return request.app.state.db


@health_router.get("/health/live")
async def health_live() -> dict[str, str]:
    return {"status": "ok"}


@health_router.get("/health/ready")
async def health_ready(request: Request) -> dict[str, str]:
    db = get_db(request)
    await db.ping()
    return {"status": "ready", "database": "connected"}


@projects_router.post("", status_code=status.HTTP_201_CREATED, response_model=ProjectOut)
async def create_project(payload: ProjectCreate, request: Request) -> ProjectOut:
    db = get_db(request)
    await db.ensure_initialized()
    now = utc_iso_now()
    doc = {
        "_id": str(uuid4()),
        "name": payload.name,
        "description": payload.description,
        "createdAt": now,
        "updatedAt": now,
    }
    await db.projects.insert_one(doc)
    return doc_to_project(doc)


@projects_router.get("", response_model=ProjectListOut)
async def list_projects(
    request: Request,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    offset: Annotated[int, Query(ge=0, le=100_000)] = 0,
) -> ProjectListOut:
    db = get_db(request)
    total = await db.projects.count_documents({})
    cursor = (
        db.projects.find({})
        .sort([("createdAt", DESCENDING), ("_id", DESCENDING)])
        .skip(offset)
        .limit(limit)
    )
    items = [doc_to_project(doc) async for doc in cursor]
    return ProjectListOut(items=items, total=total, limit=limit, offset=offset)


@projects_router.get("/{project_id}", response_model=ProjectOut)
async def get_project(project_id: UUID, request: Request) -> ProjectOut:
    db = get_db(request)
    doc = await db.projects.find_one({"_id": str(project_id)})
    if doc is None:
        raise AppError(404, "project_not_found", "Project not found.")
    return doc_to_project(doc)


@projects_router.patch("/{project_id}", response_model=ProjectOut)
async def rename_project(project_id: UUID, payload: ProjectRename, request: Request) -> ProjectOut:
    db = get_db(request)
    doc = await db.projects.find_one_and_update(
        {"_id": str(project_id)},
        {"$set": {"name": payload.name, "updatedAt": utc_iso_now()}},
        return_document=ReturnDocument.AFTER,
    )
    if doc is None:
        raise AppError(404, "project_not_found", "Project not found.")
    return doc_to_project(doc)


@projects_router.delete("/{project_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_project(project_id: UUID, request: Request) -> Response:
    db = get_db(request)
    result = await db.projects.delete_one({"_id": str(project_id)})
    if result.deleted_count == 0:
        raise AppError(404, "project_not_found", "Project not found.")
    return Response(status_code=status.HTTP_204_NO_CONTENT)
