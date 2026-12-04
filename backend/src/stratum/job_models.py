from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

JobStatus = Literal[
    "queued",
    "running",
    "cancellation_requested",
    "succeeded",
    "failed",
    "cancelled",
]

EXPERIMENT_SCHEMA_VERSION = "1.0"


class ExperimentCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    architectureVersionId: UUID
    scenarioVersionId: UUID
    priority: int = Field(default=0, ge=-10, le=10)
    replications: int = Field(default=1, ge=1, le=50)
    pricingCatalogId: str = Field(default="default-illustrative-v1", min_length=1, max_length=64)
    idempotencyKey: str | None = Field(default=None, min_length=1, max_length=128)


class ExperimentOut(BaseModel):
    id: UUID
    projectId: UUID
    architectureVersionId: UUID
    scenarioVersionId: UUID
    inputHash: str
    seed: int
    replications: int = 1
    engineVersion: str
    schemaVersion: str
    status: JobStatus
    jobId: UUID
    resultId: UUID | None = None
    error: dict | None = None
    createdAt: str
    updatedAt: str


class JobOut(BaseModel):
    id: UUID
    experimentId: UUID
    projectId: UUID
    status: JobStatus
    priority: int
    attemptCount: int
    maxRetries: int
    currentAttemptId: str | None = None
    workerId: str | None = None
    fencingToken: int | None = None
    error: dict | None = None
    createdAt: str
    updatedAt: str


class ExperimentSubmissionOut(BaseModel):
    experiment: ExperimentOut
    job: JobOut


class ExperimentDetailOut(BaseModel):
    experiment: ExperimentOut
    job: JobOut | None = None
    result: dict | None = None


class ExperimentListOut(BaseModel):
    items: list[ExperimentOut]
    total: int
    limit: int
    offset: int


def iso_or_str(val: datetime | str) -> str:
    if isinstance(val, datetime):
        return val.isoformat().replace("+00:00", "Z")
    return val


def doc_to_experiment(doc: dict) -> ExperimentOut:
    return ExperimentOut(
        id=UUID(doc["_id"]),
        projectId=UUID(doc["projectId"]),
        architectureVersionId=UUID(doc["architectureVersionId"]),
        scenarioVersionId=UUID(doc["scenarioVersionId"]),
        inputHash=doc["inputHash"],
        seed=doc["seed"],
        replications=doc.get("replications", 1),
        engineVersion=doc["engineVersion"],
        schemaVersion=doc["schemaVersion"],
        status=doc["status"],
        jobId=UUID(doc["jobId"]),
        resultId=UUID(doc["resultId"]) if doc.get("resultId") else None,
        error=doc.get("error"),
        createdAt=iso_or_str(doc["createdAt"]),
        updatedAt=iso_or_str(doc["updatedAt"]),
    )


def doc_to_job(doc: dict) -> JobOut:
    return JobOut(
        id=UUID(doc["_id"]),
        experimentId=UUID(doc["experimentId"]),
        projectId=UUID(doc["projectId"]),
        status=doc["status"],
        priority=doc["priority"],
        attemptCount=doc["attemptCount"],
        maxRetries=doc["maxRetries"],
        currentAttemptId=doc.get("currentAttemptId"),
        workerId=doc.get("workerId"),
        fencingToken=doc.get("fencingToken"),
        error=doc.get("error"),
        createdAt=iso_or_str(doc["createdAt"]),
        updatedAt=iso_or_str(doc["updatedAt"]),
    )
