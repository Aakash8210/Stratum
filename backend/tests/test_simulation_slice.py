import pytest

from infrasim.simulation import (
    AppServerConfig,
    DatabaseConfig,
    EdgeSpec,
    SimulationConfig,
    SimulationValidationError,
    TopologySpec,
    TrafficSourceConfig,
    run_simulation,
)


def make_linear_topology(
    *,
    rate_rps: float = 2.0,
    app_capacity: int = 1,
    app_queue_capacity: int = 5,
    app_service_time_s: float = 0.1,
    db_capacity: int = 1,
    db_queue_capacity: int = 5,
    db_service_time_s: float = 0.2,
    request_timeout_s: float | None = None,
) -> TopologySpec:
    return TopologySpec(
        nodes=[
            TrafficSourceConfig(id="src-1", rate_rps=rate_rps),
            AppServerConfig(
                id="app-1",
                capacity=app_capacity,
                queue_capacity=app_queue_capacity,
                service_time_s=app_service_time_s,
            ),
            DatabaseConfig(
                id="db-1",
                capacity=db_capacity,
                queue_capacity=db_queue_capacity,
                service_time_s=db_service_time_s,
            ),
        ],
        edges=[
            EdgeSpec(id="e-1", source="src-1", target="app-1"),
            EdgeSpec(id="e-2", source="app-1", target="db-1"),
        ],
        request_timeout_s=request_timeout_s,
    )


def test_deterministic_uncongested_pipeline():
    topology = make_linear_topology(
        rate_rps=2.0,
        app_service_time_s=0.1,
        db_service_time_s=0.2,
    )
    config = SimulationConfig(duration_s=5.0, seed=42)
    result = run_simulation(topology, config)

    assert result.generated == 10
    assert result.successful == 10
    assert result.rejected == 0
    assert result.failed == 0
    assert result.timed_out == 0
    assert result.unfinished == 0
    assert (
        result.generated
        == result.successful + result.rejected + result.failed + result.timed_out + result.unfinished
    )

    assert result.mean_latency_s == pytest.approx(0.3, rel=1e-6)
    assert result.p50_latency_s == pytest.approx(0.3, rel=1e-6)
    assert result.p95_latency_s == pytest.approx(0.3, rel=1e-6)
    assert result.p99_latency_s == pytest.approx(0.3, rel=1e-6)
    assert result.throughput_rps == pytest.approx(2.0, rel=1e-6)

    assert result.components["app-1"].utilization == pytest.approx(0.6, rel=1e-6)
    assert result.components["app-1"].local_service_utilization == pytest.approx(0.2, rel=1e-6)
    assert result.components["db-1"].utilization == pytest.approx(0.4, rel=1e-6)


def test_finite_queue_rejects_excess_requests_and_conserves_count():
    topology = make_linear_topology(
        rate_rps=10.0,
        app_capacity=1,
        app_queue_capacity=1,
        app_service_time_s=0.5,
        db_capacity=1,
        db_queue_capacity=5,
        db_service_time_s=0.05,
    )
    config = SimulationConfig(duration_s=0.5, seed=7)
    result = run_simulation(topology, config)

    assert result.generated == 5
    assert result.rejected == 3
    assert result.successful + result.unfinished == 2
    assert (
        result.generated
        == result.successful + result.rejected + result.failed + result.timed_out + result.unfinished
    )


def test_request_timeout_cancels_slow_requests():
    topology = make_linear_topology(
        rate_rps=1.0,
        app_service_time_s=0.1,
        db_service_time_s=0.3,
        request_timeout_s=0.25,
    )
    config = SimulationConfig(duration_s=3.0, seed=11)
    result = run_simulation(topology, config)

    assert result.generated == 3
    assert result.timed_out == 3
    assert result.successful == 0
    assert (
        result.generated
        == result.successful + result.rejected + result.failed + result.timed_out + result.unfinished
    )


def test_reproducibility_with_identical_seed():
    topology = make_linear_topology()
    config = SimulationConfig(duration_s=5.0, seed=12345)
    r1 = run_simulation(topology, config)
    r2 = run_simulation(topology, config)
    assert r1 == r2


def test_validation_rejects_disconnected_or_invalid_topology():
    bad_topology = TopologySpec(
        nodes=[
            TrafficSourceConfig(id="src-1", rate_rps=2.0),
            AppServerConfig(id="app-1", capacity=1, queue_capacity=5, service_time_s=0.1),
        ],
        edges=[],
    )
    with pytest.raises(SimulationValidationError):
        run_simulation(bad_topology, SimulationConfig(duration_s=1.0, seed=1))
