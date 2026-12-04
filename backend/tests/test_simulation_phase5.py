import pytest

from stratum.simulation import (
    AppServerConfig,
    BackgroundWorkerConfig,
    CacheConfig,
    DatabaseConfig,
    EdgeSpec,
    LoadBalancerConfig,
    MessageQueueConfig,
    PiecewiseSegment,
    RequestClassSpec,
    SimulationConfig,
    SimulationValidationError,
    TopologySpec,
    TrafficSourceConfig,
    run_simulation,
)


def assert_conserved(result):
    assert (
        result.generated
        == result.successful + result.rejected + result.failed + result.timed_out + result.unfinished
    )
    am = result.async_metrics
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


def test_scenario_b_load_balancer_round_robin_weighted_and_least_outstanding():
    # Round-robin exact 3/3 split
    nodes = [
        TrafficSourceConfig(id="src", rate_rps=2.0),
        LoadBalancerConfig(id="lb", strategy="round_robin"),
        AppServerConfig(id="app-a", capacity=1, queue_capacity=5, service_time_s=0.1),
        AppServerConfig(id="app-b", capacity=1, queue_capacity=5, service_time_s=0.1),
        DatabaseConfig(id="db", capacity=2, queue_capacity=5, service_time_s=0.05),
    ]
    edges = [
        EdgeSpec(id="e1", source="src", target="lb"),
        EdgeSpec(id="e2", source="lb", target="app-a"),
        EdgeSpec(id="e3", source="lb", target="app-b"),
        EdgeSpec(id="e4", source="app-a", target="db"),
        EdgeSpec(id="e5", source="app-b", target="db"),
    ]
    res_rr = run_simulation(TopologySpec(nodes=nodes, edges=edges), SimulationConfig(duration_s=3.0, seed=1))
    assert_conserved(res_rr)
    assert res_rr.generated == 6
    assert res_rr.successful == 6
    assert res_rr.load_balancer_metrics["lb"].routed_per_target == {"app-a": 3, "app-b": 3}

    # Weighted random (0.8 vs 0.2)
    nodes_w = list(nodes)
    nodes_w[1] = LoadBalancerConfig(
        id="lb", strategy="weighted_random", weights={"app-a": 4.0, "app-b": 1.0}
    )
    res_w = run_simulation(
        TopologySpec(nodes=nodes_w, edges=edges), SimulationConfig(duration_s=20.0, seed=42)
    )
    assert_conserved(res_w)
    routed = res_w.load_balancer_metrics["lb"].routed_per_target
    assert routed["app-a"] > routed["app-b"]

    # Invalid weights rejected
    nodes_bad_w = list(nodes)
    nodes_bad_w[1] = LoadBalancerConfig(
        id="lb", strategy="weighted_random", weights={"app-a": 0.0, "app-b": 0.0}
    )
    with pytest.raises(SimulationValidationError):
        run_simulation(TopologySpec(nodes=nodes_bad_w, edges=edges), SimulationConfig(duration_s=1.0, seed=1))

    # Least outstanding: app-a is slower (0.8s) so concurrent requests route to app-b (0.05s)
    nodes_lo = [
        TrafficSourceConfig(id="src", rate_rps=5.0),
        LoadBalancerConfig(id="lb", strategy="least_outstanding"),
        AppServerConfig(id="app-a", capacity=1, queue_capacity=5, service_time_s=0.8),
        AppServerConfig(id="app-b", capacity=1, queue_capacity=5, service_time_s=0.05),
        DatabaseConfig(id="db", capacity=2, queue_capacity=5, service_time_s=0.01),
    ]
    res_lo = run_simulation(
        TopologySpec(nodes=nodes_lo, edges=edges), SimulationConfig(duration_s=2.0, seed=1)
    )
    assert_conserved(res_lo)
    routed_lo = res_lo.load_balancer_metrics["lb"].routed_per_target
    assert routed_lo["app-b"] > routed_lo["app-a"]


def test_scenario_c_cache_hit_miss_and_zero_lookups():
    def run_cache(hit_prob: float, rate: float = 2.0):
        topo = TopologySpec(
            nodes=[
                TrafficSourceConfig(id="src", rate_rps=rate),
                LoadBalancerConfig(id="lb", strategy="round_robin"),
                AppServerConfig(id="app", capacity=2, queue_capacity=5, service_time_s=0.05),
                CacheConfig(id="cache", capacity=4, queue_capacity=5, hit_probability=hit_prob, lookup_time_s=0.01),
                DatabaseConfig(id="db", capacity=2, queue_capacity=5, service_time_s=0.1),
            ],
            edges=[
                EdgeSpec(id="e1", source="src", target="lb"),
                EdgeSpec(id="e2", source="lb", target="app"),
                EdgeSpec(id="e3", source="app", target="cache"),
                EdgeSpec(id="e4", source="cache", target="db"),
            ],
        )
        return run_simulation(topo, SimulationConfig(duration_s=3.0, seed=9))

    # 100% hit -> 0 DB arrivals
    r_hit = run_cache(1.0)
    assert_conserved(r_hit)
    assert r_hit.cache_metrics["cache"].hits == 6
    assert r_hit.cache_metrics["cache"].misses == 0
    assert r_hit.cache_metrics["cache"].observed_hit_ratio == pytest.approx(1.0)
    assert r_hit.components["db"].arrivals == 0

    # 0% hit -> all 6 hit DB
    r_miss = run_cache(0.0)
    assert_conserved(r_miss)
    assert r_miss.cache_metrics["cache"].hits == 0
    assert r_miss.cache_metrics["cache"].misses == 6
    assert r_miss.cache_metrics["cache"].observed_hit_ratio == pytest.approx(0.0)
    assert r_miss.components["db"].arrivals == 6

    # Zero traffic -> observed_hit_ratio is None (not 0)
    r_zero = run_cache(0.5, rate=0.0)
    assert_conserved(r_zero)
    assert r_zero.generated == 0
    assert r_zero.mean_latency_s is None
    assert r_zero.cache_metrics["cache"].observed_hit_ratio is None


def test_scenario_d_async_queue_and_worker_conservation():
    topo = TopologySpec(
        nodes=[
            TrafficSourceConfig(id="src", rate_rps=4.0),
            AppServerConfig(id="app", capacity=2, queue_capacity=10, service_time_s=0.02),
            MessageQueueConfig(id="mq", queue_capacity=2, enqueue_delay_s=0.005),
            BackgroundWorkerConfig(id="wrk", capacity=1, service_time_s=0.5),
            DatabaseConfig(id="db", capacity=2, queue_capacity=10, service_time_s=0.05),
        ],
        edges=[
            EdgeSpec(id="e1", source="src", target="app"),
            EdgeSpec(id="e2", source="app", target="mq", kind="async"),
            EdgeSpec(id="e3", source="mq", target="wrk", kind="async"),
            EdgeSpec(id="e4", source="wrk", target="db"),
        ],
    )
    res = run_simulation(topo, SimulationConfig(duration_s=2.0, drain_s=1.0, seed=5))
    assert_conserved(res)
    assert res.async_metrics.submission_attempts == 8
    assert res.async_metrics.accepted_jobs > 0
    assert res.async_metrics.rejected_submissions > 0
    # Accepted jobs are distinct from completed jobs
    assert res.async_metrics.completed_jobs <= res.async_metrics.accepted_jobs


def test_scenario_e_full_seven_components_and_network_latency():
    topo = TopologySpec(
        nodes=[
            TrafficSourceConfig(
                id="src",
                rate_rps=5.0,
                distribution="poisson",
                request_classes=[
                    RequestClassSpec(name="read", weight=0.7, uses_sync_dep=True, triggers_async=False),
                    RequestClassSpec(name="write", weight=0.3, uses_sync_dep=True, triggers_async=True),
                ],
            ),
            LoadBalancerConfig(id="lb", strategy="round_robin"),
            AppServerConfig(
                id="app-1",
                capacity=4,
                queue_capacity=10,
                service_time_s=0.03,
                distribution="exponential",
                usable_memory_mb=1024,
                memory_per_slot_mb=512,  # effective capacity = 2
            ),
            CacheConfig(id="cache", capacity=10, hit_probability=0.75, lookup_time_s=0.005),
            DatabaseConfig(id="db", capacity=4, queue_capacity=20, service_time_s=0.04, distribution="exponential"),
            MessageQueueConfig(id="mq", queue_capacity=100, enqueue_delay_s=0.002),
            BackgroundWorkerConfig(id="wrk", capacity=2, service_time_s=0.1, distribution="exponential"),
        ],
        edges=[
            EdgeSpec(id="e1", source="src", target="lb", latency_s=0.005),
            EdgeSpec(id="e2", source="lb", target="app-1", latency_s=0.002),
            EdgeSpec(id="e3", source="app-1", target="cache", latency_s=0.002),
            EdgeSpec(id="e4", source="cache", target="db", latency_s=0.003),
            EdgeSpec(id="e5", source="app-1", target="mq", kind="async", latency_s=0.002),
            EdgeSpec(id="e6", source="mq", target="wrk", kind="async", latency_s=0.001),
            EdgeSpec(id="e7", source="wrk", target="db", latency_s=0.003),
        ],
        request_timeout_s=2.0,
    )
    cfg = SimulationConfig(duration_s=5.0, warmup_s=1.0, drain_s=1.0, seed=2026)
    res1 = run_simulation(topo, cfg)
    res2 = run_simulation(topo, cfg)
    assert res1 == res2
    assert_conserved(res1)
    assert res1.generated > 0
    assert res1.successful > 0
    assert len(res1.time_series) > 0


def test_scenario_f_piecewise_spike_overload_and_exact_deadline_tie():
    # Piecewise spike causes rejections/timeouts and conserves all counts
    topo = TopologySpec(
        nodes=[
            TrafficSourceConfig(
                id="src",
                rate_rps=0.0,
                distribution="piecewise",
                piecewise_rates=[
                    PiecewiseSegment(start_s=0.0, end_s=1.0, rate_rps=2.0),
                    PiecewiseSegment(start_s=1.0, end_s=2.0, rate_rps=40.0),
                ],
            ),
            AppServerConfig(id="app", capacity=1, queue_capacity=2, service_time_s=0.2),
            DatabaseConfig(id="db", capacity=1, queue_capacity=2, service_time_s=0.2),
        ],
        edges=[
            EdgeSpec(id="e1", source="src", target="app"),
            EdgeSpec(id="e2", source="app", target="db"),
        ],
        request_timeout_s=0.5,
    )
    res = run_simulation(topo, SimulationConfig(duration_s=2.0, seed=3))
    assert_conserved(res)
    assert res.rejected + res.timed_out + res.unfinished > 0

    # Exact deadline == service completion tie -> deadline wins (priority 0 < priority 1)
    tie_topo = TopologySpec(
        nodes=[
            TrafficSourceConfig(id="src", rate_rps=1.0),
            AppServerConfig(id="app", capacity=1, queue_capacity=0, service_time_s=0.5),
            DatabaseConfig(id="db", capacity=1, queue_capacity=0, service_time_s=0.0),
        ],
        edges=[
            EdgeSpec(id="e1", source="src", target="app"),
            EdgeSpec(id="e2", source="app", target="db"),
        ],
        request_timeout_s=0.5,
    )
    tie_res = run_simulation(tie_topo, SimulationConfig(duration_s=2.0, seed=1))
    assert_conserved(tie_res)
    assert tie_res.timed_out == 2
    assert tie_res.successful == 0
