from collections import defaultdict

from pydantic import BaseModel, ConfigDict

from stratum.simulation.models import (
    AppServerConfig,
    CacheConfig,
    DatabaseConfig,
    LoadBalancerConfig,
    SimulationConfig,
    TopologySpec,
    TrafficSourceConfig,
)

FEATURE_SCHEMA_VERSION = "1.0"

PARAM_RANGES: dict[str, tuple[float, float]] = {
    "rate_rps": (1.0, 80.0),
    "app_count": (1.0, 4.0),
    "app_capacity": (1.0, 8.0),
    "app_service_time_s": (0.01, 0.25),
    "cache_capacity": (10.0, 100.0),
    "cache_hit_probability": (0.0, 0.95),
    "db_capacity": (1.0, 16.0),
    "db_service_time_s": (0.01, 0.25),
    "network_latency_s": (0.0, 0.05),
}

ALLOWED_STRATEGIES = {"round_robin", "least_outstanding", "weighted_random"}
TARGETS = ("mean_latency_s", "p95_latency_s", "throughput_rps")


class EligibilityResult(BaseModel):
    model_config = ConfigDict(frozen=True)

    eligible: bool
    reasons: list[str]
    features: dict[str, float | str] | None = None


def check_prediction_eligibility(
    topology: TopologySpec, config: SimulationConfig | None = None
) -> EligibilityResult:
    """Validate whether a topology & config fall inside the supported bounded ML domain."""
    reasons: list[str] = []

    if config is not None and config.failure_events:
        reasons.append("ML predictor abstains on failure/outage scenarios; run SimPy simulation instead.")

    srcs = [n for n in topology.nodes if isinstance(n, TrafficSourceConfig)]
    lbs = [n for n in topology.nodes if isinstance(n, LoadBalancerConfig)]
    apps = [n for n in topology.nodes if isinstance(n, AppServerConfig)]
    caches = [n for n in topology.nodes if isinstance(n, CacheConfig)]
    dbs = [n for n in topology.nodes if isinstance(n, DatabaseConfig)]

    if len(topology.nodes) != len(srcs) + len(lbs) + len(apps) + len(caches) + len(dbs):
        reasons.append(
            "Unsupported component types present (async MessageQueue/BackgroundWorker not in ML domain)."
        )
    if len(srcs) != 1 or len(lbs) != 1 or len(caches) != 1 or len(dbs) != 1 or not (1 <= len(apps) <= 4):
        reasons.append(
            "Topology must match: 1 TrafficSource -> 1 LoadBalancer -> 1..4 AppServers -> 1 Cache -> 1 Database."
        )

    if reasons:
        return EligibilityResult(eligible=False, reasons=reasons)

    src, lb, cache, db = srcs[0], lbs[0], caches[0], dbs[0]
    if src.distribution != "poisson":
        reasons.append("TrafficSource distribution must be 'poisson' for ML prediction.")
    if lb.strategy not in ALLOWED_STRATEGIES:
        reasons.append(f"Unsupported LB strategy '{lb.strategy}'.")

    # Verify edge wiring matches Src -> LB -> Apps -> Cache -> DB
    outgoing: dict[str, set[str]] = defaultdict(set)
    for e in topology.edges:
        outgoing[e.source].add(e.target)

    app_ids = {a.id for a in apps}
    if outgoing[src.id] != {lb.id}:
        reasons.append("TrafficSource must connect directly to LoadBalancer.")
    if outgoing[lb.id] != app_ids:
        reasons.append("LoadBalancer must connect to all AppServers.")
    for a in apps:
        if outgoing[a.id] != {cache.id}:
            reasons.append(f"AppServer {a.id} must connect directly to Cache.")
    if outgoing[cache.id] != {db.id}:
        reasons.append("Cache must connect directly to Database.")

    # Homogeneous app server pool check
    first_app = apps[0]
    for a in apps[1:]:
        if (a.capacity, a.service_time_s) != (first_app.capacity, first_app.service_time_s):
            reasons.append("AppServer pool must be homogeneous (matching capacity and service_time_s).")
            break

    max_edge_lat = max((e.latency_s for e in topology.edges), default=0.0)
    raw_features: dict[str, float | str] = {
        "rate_rps": float(src.rate_rps),
        "app_count": float(len(apps)),
        "app_capacity": float(first_app.effective_capacity),
        "app_service_time_s": float(first_app.service_time_s),
        "cache_capacity": float(cache.capacity),
        "cache_hit_probability": float(cache.hit_probability),
        "db_capacity": float(db.capacity),
        "db_service_time_s": float(db.service_time_s),
        "network_latency_s": float(max_edge_lat),
        "strategy": lb.strategy,
    }

    for key, (lo, hi) in PARAM_RANGES.items():
        val = float(raw_features[key])
        if val < lo or val > hi:
            reasons.append(f"Parameter '{key}'={val} is outside supported range [{lo}, {hi}].")

    if reasons:
        return EligibilityResult(eligible=False, reasons=reasons)
    return EligibilityResult(eligible=True, reasons=[], features=raw_features)
