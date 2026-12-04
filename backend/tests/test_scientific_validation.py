import pytest

from stratum.simulation import (
    AppServerConfig,
    DatabaseConfig,
    EdgeSpec,
    SimulationConfig,
    TopologySpec,
    TrafficSourceConfig,
    run_simulation,
)
from stratum.simulation.validation_analytics import (
    mm1_analytical,
    mmc_analytical,
    run_replications,
)


def test_mm1_analytical_validation_with_replications():
    # M/M/1: lambda = 4.0 rps, mu = 10.0 rps (service_time = 0.1s), rho = 0.4
    # Analytical: W = 1 / (10 - 4) = 0.16667s, rho = 0.4, L = 4 * 0.16667 = 0.6667
    analytical = mm1_analytical(arrival_rate_rps=4.0, service_rate_rps=10.0)
    assert analytical.utilization == pytest.approx(0.4, rel=1e-6)
    assert analytical.mean_response_time_s == pytest.approx(1.0 / 6.0, rel=1e-6)

    topo = TopologySpec(
        nodes=[
            TrafficSourceConfig(id="src", rate_rps=4.0, distribution="poisson"),
            AppServerConfig(
                id="app",
                capacity=1,
                queue_capacity=10_000,
                service_time_s=0.1,
                distribution="exponential",
            ),
            DatabaseConfig(id="db", capacity=10, queue_capacity=10_000, service_time_s=0.0),
        ],
        edges=[
            EdgeSpec(id="e1", source="src", target="app"),
            EdgeSpec(id="e2", source="app", target="db"),
        ],
    )
    summary = run_replications(
        topo,
        SimulationConfig(duration_s=150.0, warmup_s=20.0, drain_s=10.0, seed=100, record_time_series=False),
        num_replications=10,
    )

    assert summary.mean_latency_s.mean is not None
    assert summary.mean_latency_s.ci_lower is not None
    assert summary.mean_latency_s.ci_upper is not None
    # Empirical mean within 10% of M/M/1 analytical W
    assert abs(summary.mean_latency_s.mean - analytical.mean_response_time_s) / analytical.mean_response_time_s < 0.10
    # Empirical utilization within 10% of rho = 0.4
    emp_rho = summary.component_utilization["app"].mean
    assert emp_rho is not None
    assert abs(emp_rho - analytical.utilization) / analytical.utilization < 0.10
    # Little's Law check: empirical L = empirical_throughput * empirical_W ~ analytical.mean_in_system
    assert summary.throughput_rps.mean is not None
    emp_l = summary.throughput_rps.mean * summary.mean_latency_s.mean
    assert abs(emp_l - analytical.mean_in_system) / analytical.mean_in_system < 0.15


def test_mmc_erlang_c_validation_with_replications():
    # M/M/3: lambda = 12.0 rps, mu = 5.0 rps (service_time = 0.2s), c = 3 -> rho = 0.8
    analytical = mmc_analytical(arrival_rate_rps=12.0, service_rate_rps=5.0, servers=3)
    assert analytical.utilization == pytest.approx(0.8, rel=1e-6)

    topo = TopologySpec(
        nodes=[
            TrafficSourceConfig(id="src", rate_rps=12.0, distribution="poisson"),
            AppServerConfig(
                id="app",
                capacity=3,
                queue_capacity=10_000,
                service_time_s=0.2,
                distribution="exponential",
            ),
            DatabaseConfig(id="db", capacity=20, queue_capacity=10_000, service_time_s=0.0),
        ],
        edges=[
            EdgeSpec(id="e1", source="src", target="app"),
            EdgeSpec(id="e2", source="app", target="db"),
        ],
    )
    summary = run_replications(
        topo,
        SimulationConfig(duration_s=120.0, warmup_s=20.0, drain_s=10.0, seed=500, record_time_series=False),
        num_replications=10,
    )

    assert summary.mean_latency_s.mean is not None
    assert abs(summary.mean_latency_s.mean - analytical.mean_response_time_s) / analytical.mean_response_time_s < 0.12
    emp_rho = summary.component_utilization["app"].mean
    assert emp_rho is not None
    assert abs(emp_rho - analytical.utilization) / analytical.utilization < 0.10


def test_bounded_trace_and_latency_histogram():
    topo = TopologySpec(
        nodes=[
            TrafficSourceConfig(id="src", rate_rps=5.0),
            AppServerConfig(id="app", capacity=1, queue_capacity=5, service_time_s=0.05),
            DatabaseConfig(id="db", capacity=1, queue_capacity=5, service_time_s=0.05),
        ],
        edges=[
            EdgeSpec(id="e1", source="src", target="app"),
            EdgeSpec(id="e2", source="app", target="db"),
        ],
    )
    res = run_simulation(
        topo,
        SimulationConfig(duration_s=3.0, seed=1, record_trace=True, max_trace_events=5),
    )
    assert len(res.event_trace) == 5
    assert sum(b.count for b in res.latency_histogram) == res.successful
    assert len(res.time_series) > 0
