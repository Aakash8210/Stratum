import hashlib
import json
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from stratum.simulation.models import (
    AppServerConfig,
    DatabaseConfig,
    EdgeSpec,
    FailureEventSpec,
    TrafficSourceConfig,
)

TrimmedName = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=120),
]
DescriptionStr = Annotated[str, StringConstraints(max_length=2000)]

ARCHITECTURE_SCHEMA_VERSION = "1.0"
SCENARIO_SCHEMA_VERSION = "1.0"


class LoadBalancerConfig(BaseModel):
    model_config = ConfigDict(frozen=True)

    id: str = Field(min_length=1)
    type: Literal["load_balancer"] = "load_balancer"
    label: str = Field(default="Load Balancer", min_length=1, max_length=80)
    strategy: Literal["round_robin", "weighted_random", "least_outstanding"] = "round_robin"
    capacity: int = Field(default=100, ge=1)


class CacheConfig(BaseModel):
    model_config = ConfigDict(frozen=True)

    id: str = Field(min_length=1)
    type: Literal["cache"] = "cache"
    label: str = Field(default="Cache", min_length=1, max_length=80)
    capacity: int = Field(default=50, ge=1)
    hit_probability: float = Field(default=0.8, ge=0.0, le=1.0)
    lookup_time_s: float = Field(default=0.005, ge=0.0)


class MessageQueueConfig(BaseModel):
    model_config = ConfigDict(frozen=True)

    id: str = Field(min_length=1)
    type: Literal["message_queue"] = "message_queue"
    label: str = Field(default="Message Queue", min_length=1, max_length=80)
    queue_capacity: int = Field(default=500, ge=1)
    enqueue_delay_s: float = Field(default=0.002, ge=0.0)


class BackgroundWorkerConfig(BaseModel):
    model_config = ConfigDict(frozen=True)

    id: str = Field(min_length=1)
    type: Literal["background_worker"] = "background_worker"
    label: str = Field(default="Background Worker", min_length=1, max_length=80)
    capacity: int = Field(default=4, ge=1)
    service_time_s: float = Field(default=0.25, ge=0.0)


class DesignEdgeSpec(EdgeSpec):
    kind: Literal["sync", "async"] = "sync"


DesignNodeConfig = Annotated[
    TrafficSourceConfig
    | LoadBalancerConfig
    | AppServerConfig
    | DatabaseConfig
    | CacheConfig
    | MessageQueueConfig
    | BackgroundWorkerConfig,
    Field(discriminator="type"),
]


class ArchitectureCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: TrimmedName
    description: DescriptionStr = ""
    nodes: list[DesignNodeConfig] = Field(min_length=1, max_length=50)
    edges: list[DesignEdgeSpec] = Field(max_length=100)
    positions: dict[str, dict[str, float]] = Field(default_factory=dict)
    requestTimeoutS: float | None = Field(default=None, gt=0, le=3600)


class ArchitectureFork(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: TrimmedName | None = None
    description: DescriptionStr | None = None
    nodes: list[DesignNodeConfig] | None = Field(default=None, min_length=1, max_length=50)
    edges: list[DesignEdgeSpec] | None = Field(default=None, max_length=100)
    positions: dict[str, dict[str, float]] | None = None
    requestTimeoutS: float | None = Field(default=None, gt=0, le=3600)


class ArchitectureVersionOut(BaseModel):
    id: UUID
    projectId: UUID
    version: int
    name: str
    description: str
    nodes: list[DesignNodeConfig]
    edges: list[DesignEdgeSpec]
    positions: dict[str, dict[str, float]] = Field(default_factory=dict)
    requestTimeoutS: float | None
    schemaVersion: str
    inputHash: str
    createdAt: str


class ArchitectureListOut(BaseModel):
    items: list[ArchitectureVersionOut]
    total: int
    limit: int
    offset: int


class ScenarioCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    architectureVersionId: UUID
    scenarioId: UUID | None = None
    name: TrimmedName
    durationS: float = Field(gt=0, le=3600)
    warmupS: float = Field(default=0.0, ge=0.0, le=3600)
    drainS: float = Field(default=0.0, ge=0.0, le=3600)
    seed: int = Field(ge=0)
    rateRpsOverride: float | None = Field(default=None, gt=0, le=100_000)
    requestTimeoutSOverride: float | None = Field(default=None, gt=0, le=3600)
    failureEvents: list[FailureEventSpec] = Field(default_factory=list, max_length=50)


class ScenarioVersionOut(BaseModel):
    id: UUID
    projectId: UUID
    architectureVersionId: UUID
    scenarioId: UUID
    version: int
    name: str
    durationS: float
    warmupS: float = 0.0
    drainS: float = 0.0
    seed: int
    rateRpsOverride: float | None
    requestTimeoutSOverride: float | None
    failureEvents: list[FailureEventSpec] = Field(default_factory=list)
    schemaVersion: str
    inputHash: str
    createdAt: str


class ScenarioListOut(BaseModel):
    items: list[ScenarioVersionOut]
    total: int
    limit: int
    offset: int


def compute_canonical_hash(payload: dict) -> str:
    encoded = json.dumps(payload, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def doc_to_architecture(doc: dict) -> ArchitectureVersionOut:
    return ArchitectureVersionOut(
        id=UUID(doc["_id"]),
        projectId=UUID(doc["projectId"]),
        version=doc["version"],
        name=doc["name"],
        description=doc.get("description", ""),
        nodes=doc["nodes"],
        edges=doc["edges"],
        positions=doc.get("positions", {}),
        requestTimeoutS=doc.get("requestTimeoutS"),
        schemaVersion=doc["schemaVersion"],
        inputHash=doc["inputHash"],
        createdAt=doc["createdAt"],
    )


def doc_to_scenario(doc: dict) -> ScenarioVersionOut:
    return ScenarioVersionOut(
        id=UUID(doc["_id"]),
        projectId=UUID(doc["projectId"]),
        architectureVersionId=UUID(doc["architectureVersionId"]),
        scenarioId=UUID(doc["scenarioId"]),
        version=doc["version"],
        name=doc["name"],
        durationS=doc["durationS"],
        warmupS=doc.get("warmupS", 0.0),
        drainS=doc.get("drainS", 0.0),
        seed=doc["seed"],
        rateRpsOverride=doc.get("rateRpsOverride"),
        requestTimeoutSOverride=doc.get("requestTimeoutSOverride"),
        failureEvents=doc.get("failureEvents", []),
        schemaVersion=doc["schemaVersion"],
        inputHash=doc["inputHash"],
        createdAt=doc["createdAt"],
    )
