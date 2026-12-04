from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field


class PiecewiseSegment(BaseModel):
    model_config = ConfigDict(frozen=True)

    start_s: float = Field(ge=0)
    end_s: float = Field(gt=0)
    rate_rps: float = Field(ge=0)


class RequestClassSpec(BaseModel):
    model_config = ConfigDict(frozen=True)

    name: str = Field(min_length=1, max_length=64)
    weight: float = Field(gt=0)
    service_multiplier: float = Field(default=1.0, gt=0)
    uses_sync_dep: bool = True
    triggers_async: bool = False


class TrafficSourceConfig(BaseModel):
    model_config = ConfigDict(frozen=True)

    id: str = Field(min_length=1)
    type: Literal["traffic_source"] = "traffic_source"
    rate_rps: float = Field(ge=0)
    distribution: Literal["constant", "poisson", "piecewise"] = "constant"
    piecewise_rates: list[PiecewiseSegment] = Field(default_factory=list, max_length=50)
    request_classes: list[RequestClassSpec] = Field(default_factory=list, max_length=10)


class LoadBalancerConfig(BaseModel):
    model_config = ConfigDict(frozen=True)

    id: str = Field(min_length=1)
    type: Literal["load_balancer"] = "load_balancer"
    strategy: Literal["round_robin", "weighted_random", "least_outstanding"] = "round_robin"
    capacity: int = Field(default=100, ge=1)
    weights: dict[str, float] = Field(default_factory=dict)
    health_check_delay_s: float = Field(default=0.0, ge=0.0)


class FailureEventSpec(BaseModel):
    model_config = ConfigDict(frozen=True)

    id: str = Field(min_length=1)
    kind: Literal["component_outage", "network_degradation"]
    target_id: str = Field(min_length=1)
    start_s: float = Field(ge=0.0)
    duration_s: float = Field(gt=0.0)
    extra_latency_s: float = Field(default=0.0, ge=0.0)
    drop_probability: float = Field(default=0.0, ge=0.0, le=1.0)


class AppServerConfig(BaseModel):
    model_config = ConfigDict(frozen=True)

    id: str = Field(min_length=1)
    type: Literal["app_server"] = "app_server"
    capacity: int = Field(ge=1)
    queue_capacity: int = Field(ge=0)
    service_time_s: float = Field(ge=0)
    distribution: Literal["fixed", "exponential"] = "fixed"
    usable_memory_mb: int | None = Field(default=None, ge=1)
    memory_per_slot_mb: int | None = Field(default=None, ge=1)

    @property
    def effective_capacity(self) -> int:
        if self.usable_memory_mb is not None and self.memory_per_slot_mb is not None:
            return min(self.capacity, self.usable_memory_mb // self.memory_per_slot_mb)
        return self.capacity


class DatabaseConfig(BaseModel):
    model_config = ConfigDict(frozen=True)

    id: str = Field(min_length=1)
    type: Literal["database"] = "database"
    capacity: int = Field(ge=1)
    queue_capacity: int = Field(ge=0)
    service_time_s: float = Field(ge=0)
    distribution: Literal["fixed", "exponential"] = "fixed"


class CacheConfig(BaseModel):
    model_config = ConfigDict(frozen=True)

    id: str = Field(min_length=1)
    type: Literal["cache"] = "cache"
    capacity: int = Field(default=50, ge=1)
    queue_capacity: int = Field(default=50, ge=0)
    hit_probability: float = Field(default=0.8, ge=0.0, le=1.0)
    lookup_time_s: float = Field(default=0.005, ge=0.0)


class MessageQueueConfig(BaseModel):
    model_config = ConfigDict(frozen=True)

    id: str = Field(min_length=1)
    type: Literal["message_queue"] = "message_queue"
    queue_capacity: int = Field(default=500, ge=1)
    enqueue_delay_s: float = Field(default=0.002, ge=0.0)


class BackgroundWorkerConfig(BaseModel):
    model_config = ConfigDict(frozen=True)

    id: str = Field(min_length=1)
    type: Literal["background_worker"] = "background_worker"
    capacity: int = Field(default=4, ge=1)
    service_time_s: float = Field(default=0.25, ge=0.0)
    distribution: Literal["fixed", "exponential"] = "fixed"
    job_timeout_s: float | None = Field(default=None, gt=0)


NodeConfig = Annotated[
    TrafficSourceConfig
    | LoadBalancerConfig
    | AppServerConfig
    | DatabaseConfig
    | CacheConfig
    | MessageQueueConfig
    | BackgroundWorkerConfig,
    Field(discriminator="type"),
]


class EdgeSpec(BaseModel):
    model_config = ConfigDict(frozen=True)

    id: str = Field(min_length=1)
    source: str = Field(min_length=1)
    target: str = Field(min_length=1)
    kind: Literal["sync", "async"] = "sync"
    latency_s: float = Field(default=0.0, ge=0.0)


class TopologySpec(BaseModel):
    model_config = ConfigDict(frozen=True)

    nodes: list[NodeConfig] = Field(min_length=1, max_length=50)
    edges: list[EdgeSpec] = Field(max_length=100)
    request_timeout_s: float | None = Field(default=None, gt=0)


class SimulationConfig(BaseModel):
    model_config = ConfigDict(frozen=True)

    duration_s: float = Field(gt=0, le=3600)
    seed: int = Field(ge=0)
    warmup_s: float = Field(default=0.0, ge=0.0)
    drain_s: float = Field(default=0.0, ge=0.0)
    max_requests: int = Field(default=100_000, ge=1, le=500_000)
    max_events: int = Field(default=2_000_000, ge=100, le=10_000_000)
    record_time_series: bool = True
    bucket_s: float = Field(default=1.0, gt=0)
    record_trace: bool = False
    max_trace_events: int = Field(default=2000, ge=0, le=10_000)
    failure_events: list[FailureEventSpec] = Field(default_factory=list, max_length=50)


class ComponentMetrics(BaseModel):
    model_config = ConfigDict(frozen=True)

    node_id: str
    node_type: str
    arrivals: int
    completed: int
    rejected: int
    utilization: float
    local_service_utilization: float
    mean_queue_wait_s: float
    max_queue_length: int


class LoadBalancerMetrics(BaseModel):
    model_config = ConfigDict(frozen=True)

    node_id: str
    routed_per_target: dict[str, int]
    routing_failures: int


class CacheMetrics(BaseModel):
    model_config = ConfigDict(frozen=True)

    node_id: str
    lookups: int
    hits: int
    misses: int
    observed_hit_ratio: float | None
    rejections: int


class AsyncMetrics(BaseModel):
    model_config = ConfigDict(frozen=True)

    submission_attempts: int = 0
    accepted_jobs: int = 0
    rejected_submissions: int = 0
    cancelled_before_commit: int = 0
    pending_submissions: int = 0
    completed_jobs: int = 0
    failed_jobs: int = 0
    timed_out_jobs: int = 0
    unfinished_jobs: int = 0
    queue_backlog: int = 0
    mean_processing_latency_s: float | None = None


class LatencyBin(BaseModel):
    model_config = ConfigDict(frozen=True)

    lower_s: float
    upper_s: float
    count: int


class TraceEvent(BaseModel):
    model_config = ConfigDict(frozen=True)

    time_s: float
    event_type: str
    entity_id: int
    node_id: str


class TimeSeriesBucket(BaseModel):
    model_config = ConfigDict(frozen=True)

    bucket_start_s: float
    arrivals: int
    completions: int
    rejections: int
    timeouts: int
    async_accepted: int
    async_completed: int
    mean_latency_s: float | None = None
    component_utilization: dict[str, float] = Field(default_factory=dict)
    component_queue_length: dict[str, float] = Field(default_factory=dict)
    edge_transfers: dict[str, int] = Field(default_factory=dict)


class SimulationResult(BaseModel):
    model_config = ConfigDict(frozen=True)

    engine_version: str
    seed: int
    duration_s: float
    warmup_s: float = 0.0
    drain_s: float = 0.0
    input_hash: str
    limit_exceeded: str | None = None
    generated: int
    successful: int
    rejected: int
    failed: int
    timed_out: int
    unfinished: int
    mean_latency_s: float | None
    p50_latency_s: float | None
    p95_latency_s: float | None
    p99_latency_s: float | None
    throughput_rps: float
    success_rate: float | None = None
    components: dict[str, ComponentMetrics]
    load_balancer_metrics: dict[str, LoadBalancerMetrics] = Field(default_factory=dict)
    cache_metrics: dict[str, CacheMetrics] = Field(default_factory=dict)
    async_metrics: AsyncMetrics = Field(default_factory=AsyncMetrics)
    time_series: list[TimeSeriesBucket] = Field(default_factory=list)
    latency_histogram: list[LatencyBin] = Field(default_factory=list)
    event_trace: list[TraceEvent] = Field(default_factory=list)
    component_uptime: dict[str, float] = Field(default_factory=dict)
    failure_reasons: dict[str, int] = Field(default_factory=dict)
    outage_events_recorded: list[dict] = Field(default_factory=list)
