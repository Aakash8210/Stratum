import pytest

from stratum.simulation import (
    AppServerConfig,
    BackgroundWorkerConfig,
    DatabaseConfig,
    EdgeSpec,
    FailureEventSpec,
    LoadBalancerConfig,
    MessageQueueConfig,
    SimulationConfig,
    SimulationValidationError,
    TopologySpec,
    TrafficSourceConfig,
    run_simulation,
)


def assert_conserved(res):
    assert (
        res.generated
        == res.successful + res.rejected + res.failed + res.timed_out + res.unfinished
    )
    am = res.async_metrics
    assert (
        am.submission_attempts
        == am.accepted_jobs
        + am.rejected_submissions
        + am.cancelled_before_commit
        + am.pending_submissions
    )
    assert (
        am.accepted_jobs
        == am.completed_jobs + am.failed_jobs + am.timed_out_jobs + am.unfinished_jobs
    )


def test_database_outage_and_recovery():
    topo = TopologySpec(
        nodes=[
            TrafficSourceConfig(id="src", rate_rps=2.0),
            AppServerConfig(id="app", capacity=2, queue_capacity=5, service_time_s=0.05),
            DatabaseConfig(id="db", capacity=2, queue_capacity=5, service_time_s=0.05),
        ],
        edges=[
            EdgeSpec(id="e1", source="src", target="app"),
            EdgeSpec(id="e2", source="app", target="db"),
        ],
    )
    cfg = SimulationConfig(
        duration_s=10.0,
        seed=1,
        failure_events=[
            FailureEventSpec(
                id="f-db",
                kind="component_outage",
                target_id="db",
                start_s=2.0,
                duration_s=4.0,
            )
        ],
    )
    res = run_simulation(topo, cfg)
    assert_conserved(res)
    assert res.generated == 20
    assert res.failed > 0
    assert res.successful > 0
    assert res.failure_reasons.get("component_outage", 0) == res.failed
    assert res.component_uptime["db"] == pytest.approx(0.6, abs=0.01)


def test_app_server_redundancy_and_lb_failover():
    topo = TopologySpec(
        nodes=[
            TrafficSourceConfig(id="src", rate_rps=4.0),
            LoadBalancerConfig(id="lb", strategy="round_robin", health_check_delay_s=0.0),
            AppServerConfig(id="app-a", capacity=2, queue_capacity=10, service_time_s=0.05),
            AppServerConfig(id="app-b", capacity=2, queue_capacity=10, service_time_s=0.05),
            DatabaseConfig(id="db", capacity=4, queue_capacity=10, service_time_s=0.02),
        ],
        edges=[
            EdgeSpec(id="e1", source="src", target="lb"),
            EdgeSpec(id="e2", source="lb", target="app-a"),
            EdgeSpec(id="e3", source="lb", target="app-b"),
            EdgeSpec(id="e4", source="app-a", target="db"),
            EdgeSpec(id="e5", source="app-b", target="db"),
        ],
    )
    cfg = SimulationConfig(
        duration_s=8.0,
        seed=2,
        failure_events=[
            FailureEventSpec(
                id="f-appa",
                kind="component_outage",
                target_id="app-a",
                start_s=2.0,
                duration_s=4.0,
            )
        ],
    )
    res = run_simulation(topo, cfg)
    assert_conserved(res)
    routed = res.load_balancer_metrics["lb"].routed_per_target
    # app-b absorbs traffic while app-a is down
    assert routed["app-b"] > routed["app-a"]
    assert res.successful >= 28  # nearly all 32 requests succeed via redundancy


def test_committed_async_jobs_preserved_during_worker_outage():
    topo = TopologySpec(
        nodes=[
            TrafficSourceConfig(id="src", rate_rps=2.0),
            AppServerConfig(id="app", capacity=2, queue_capacity=10, service_time_s=0.02),
            MessageQueueConfig(id="mq", queue_capacity=50, enqueue_delay_s=0.005),
            BackgroundWorkerConfig(id="wrk", capacity=2, service_time_s=0.1),
            DatabaseConfig(id="db", capacity=2, queue_capacity=10, service_time_s=0.02),
        ],
        edges=[
            EdgeSpec(id="e1", source="src", target="app"),
            EdgeSpec(id="e2", source="app", target="mq", kind="async"),
            EdgeSpec(id="e3", source="mq", target="wrk", kind="async"),
            EdgeSpec(id="e4", source="wrk", target="db"),
        ],
    )
    cfg = SimulationConfig(
        duration_s=4.0,
        drain_s=4.0,
        seed=5,
        failure_events=[
            FailureEventSpec(
                id="f-wrk",
                kind="component_outage",
                target_id="wrk",
                start_s=1.0,
                duration_s=2.0,
            )
        ],
    )
    res = run_simulation(topo, cfg)
    assert_conserved(res)
    assert res.async_metrics.accepted_jobs == 8
    # Jobs committed while worker was down resume and complete after recovery
    assert res.async_metrics.completed_jobs + res.async_metrics.failed_jobs == 8
    assert res.async_metrics.completed_jobs >= 6


def test_network_degradation_and_transfer_drops():
    topo = TopologySpec(
        nodes=[
            TrafficSourceConfig(id="src", rate_rps=10.0),
            AppServerConfig(id="app", capacity=4, queue_capacity=10, service_time_s=0.01),
            DatabaseConfig(id="db", capacity=4, queue_capacity=10, service_time_s=0.01),
        ],
        edges=[
            EdgeSpec(id="e1", source="src", target="app"),
            EdgeSpec(id="e2", source="app", target="db"),
        ],
    )
    cfg = SimulationConfig(
        duration_s=5.0,
        seed=99,
        failure_events=[
            FailureEventSpec(
                id="f-net",
                kind="network_degradation",
                target_id="e2",
                start_s=0.0,
                duration_s=5.0,
                extra_latency_s=0.1,
                drop_probability=0.5,
            )
        ],
    )
    res = run_simulation(topo, cfg)
    assert_conserved(res)
    assert res.failure_reasons.get("network_drop", 0) > 0
    assert res.mean_latency_s is not None and res.mean_latency_s >= 0.11


def test_invalid_failure_target_rejected():
    topo = TopologySpec(
        nodes=[
            TrafficSourceConfig(id="src", rate_rps=2.0),
            AppServerConfig(id="app", capacity=1, queue_capacity=5, service_time_s=0.1),
            DatabaseConfig(id="db", capacity=1, queue_capacity=5, service_time_s=0.1),
        ],
        edges=[
            EdgeSpec(id="e1", source="src", target="app"),
            EdgeSpec(id="e2", source="app", target="db"),
        ],
    )
    with pytest.raises(SimulationValidationError):
        run_simulation(
            topo,
            SimulationConfig(
                duration_s=2.0,
                seed=1,
                failure_events=[
                    FailureEventSpec(
                        id="bad", kind="component_outage", target_id="src", start_s=0.0, duration_s=1.0
                    )
                ],
            ),
        )
