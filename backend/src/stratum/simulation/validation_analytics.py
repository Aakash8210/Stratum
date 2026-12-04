import math

import numpy as np
from pydantic import BaseModel, ConfigDict
from scipy import stats as scipy_stats

from stratum.simulation.engine import run_simulation
from stratum.simulation.models import SimulationConfig, TopologySpec


class AnalyticalQueueMetrics(BaseModel):
    model_config = ConfigDict(frozen=True)

    model: str
    arrival_rate_rps: float
    service_rate_rps: float
    servers: int
    utilization: float
    erlang_c_wait_prob: float
    mean_queue_wait_s: float
    mean_response_time_s: float
    mean_in_queue: float
    mean_in_system: float


class MetricCI(BaseModel):
    model_config = ConfigDict(frozen=True)

    mean: float | None
    std: float | None
    ci_lower: float | None
    ci_upper: float | None
    n: int


class ReplicationSummary(BaseModel):
    model_config = ConfigDict(frozen=True)

    num_replications: int
    seeds: list[int]
    mean_latency_s: MetricCI
    p95_latency_s: MetricCI
    throughput_rps: MetricCI
    success_rate: MetricCI
    component_utilization: dict[str, MetricCI]


def mm1_analytical(arrival_rate_rps: float, service_rate_rps: float) -> AnalyticalQueueMetrics:
    return mmc_analytical(arrival_rate_rps, service_rate_rps, servers=1)


def mmc_analytical(
    arrival_rate_rps: float, service_rate_rps: float, servers: int
) -> AnalyticalQueueMetrics:
    if servers < 1 or arrival_rate_rps <= 0 or service_rate_rps <= 0:
        raise ValueError("Invalid queueing parameters.")
    rho = arrival_rate_rps / (servers * service_rate_rps)
    if rho >= 1.0:
        raise ValueError(f"Unstable queue: rho={rho:.4f} >= 1.0")

    a = arrival_rate_rps / service_rate_rps
    sum_terms = sum((a**k) / math.factorial(k) for k in range(servers))
    last_term = (a**servers) / (math.factorial(servers) * (1.0 - rho))
    p0 = 1.0 / (sum_terms + last_term)
    p_wait = last_term * p0

    w_q = p_wait / (servers * service_rate_rps * (1.0 - rho))
    w = w_q + (1.0 / service_rate_rps)
    l_q = arrival_rate_rps * w_q
    l_sys = arrival_rate_rps * w

    return AnalyticalQueueMetrics(
        model="M/M/1" if servers == 1 else f"M/M/{servers}",
        arrival_rate_rps=arrival_rate_rps,
        service_rate_rps=service_rate_rps,
        servers=servers,
        utilization=rho,
        erlang_c_wait_prob=p_wait,
        mean_queue_wait_s=w_q,
        mean_response_time_s=w,
        mean_in_queue=l_q,
        mean_in_system=l_sys,
    )


def compute_ci_95(values: list[float]) -> MetricCI:
    n = len(values)
    if n == 0:
        return MetricCI(mean=None, std=None, ci_lower=None, ci_upper=None, n=0)
    arr = np.array(values, dtype=float)
    mean = float(np.mean(arr))
    if n == 1:
        return MetricCI(mean=mean, std=0.0, ci_lower=mean, ci_upper=mean, n=1)
    std = float(np.std(arr, ddof=1))
    se = std / math.sqrt(n)
    t_crit = float(scipy_stats.t.ppf(0.975, df=n - 1))
    margin = t_crit * se
    return MetricCI(
        mean=mean,
        std=std,
        ci_lower=mean - margin,
        ci_upper=mean + margin,
        n=n,
    )


def run_replications(
    topology: TopologySpec,
    base_config: SimulationConfig,
    num_replications: int = 10,
    base_seed: int | None = None,
) -> ReplicationSummary:
    if num_replications < 2 or num_replications > 50:
        raise ValueError("num_replications must be between 2 and 50.")
    start_seed = base_config.seed if base_seed is None else base_seed
    seeds = [start_seed + i for i in range(num_replications)]

    mean_lats: list[float] = []
    p95_lats: list[float] = []
    throughputs: list[float] = []
    success_rates: list[float] = []
    comp_utils: dict[str, list[float]] = {}

    for s in seeds:
        cfg = base_config.model_copy(update={"seed": s})
        res = run_simulation(topology, cfg)
        if res.mean_latency_s is not None:
            mean_lats.append(res.mean_latency_s)
        if res.p95_latency_s is not None:
            p95_lats.append(res.p95_latency_s)
        throughputs.append(res.throughput_rps)
        if res.success_rate is not None:
            success_rates.append(res.success_rate)
        for nid, comp in res.components.items():
            comp_utils.setdefault(nid, []).append(comp.utilization)

    return ReplicationSummary(
        num_replications=num_replications,
        seeds=seeds,
        mean_latency_s=compute_ci_95(mean_lats),
        p95_latency_s=compute_ci_95(p95_lats),
        throughput_rps=compute_ci_95(throughputs),
        success_rate=compute_ci_95(success_rates),
        component_utilization={nid: compute_ci_95(vals) for nid, vals in comp_utils.items()},
    )
