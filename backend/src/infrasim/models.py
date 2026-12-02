from datetime import UTC, datetime
from typing import Annotated
from uuid import UUID

from pydantic import BaseModel, ConfigDict, StringConstraints

TrimmedName = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=120),
]
DescriptionStr = Annotated[str, StringConstraints(max_length=2000)]


class ProjectCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: TrimmedName
    description: DescriptionStr = ""


class ProjectRename(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: TrimmedName


class ProjectOut(BaseModel):
    id: UUID
    name: str
    description: str
    createdAt: str
    updatedAt: str


class ProjectListOut(BaseModel):
    items: list[ProjectOut]
    total: int
    limit: int
    offset: int


def utc_iso_now() -> str:
    return datetime.now(UTC).isoformat().replace("+00:00", "Z")


def doc_to_project(doc: dict) -> ProjectOut:
    return ProjectOut(
        id=UUID(doc["_id"]),
        name=doc["name"],
        description=doc.get("description", ""),
        createdAt=doc["createdAt"],
        updatedAt=doc["updatedAt"],
    )
