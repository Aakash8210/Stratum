from decimal import Decimal

from stratum.cost import ComponentPriceRate, PricingCatalogSpec, default_pricing_catalog
from stratum.optimization import OptimizationConstraints, run_optimization_study
from stratum.simulation import (
    AppServerConfig,
    CacheConfig,
    DatabaseConfig,
    EdgeSpec,
    SimulationConfig,
    TopologySpec,
    TrafficSourceConfig,
)


def make_underprovisioned_topology():
    # Rate 10 RPS with app cap=1, service=0.15s -> saturated! Scaling app cap>=2 fixes it.
    return TopologySpec(
        nodes=[
            TrafficSourceConfig(id="src-1", rate_rps=10.0, distribution="poisson"),
            AppServerConfig(id="app-1", capacity=1, queue_capacity=10, service_time_s=0.15),
            CacheConfig(id="cache-1", capacity=20, hit_probability=0.8, lookup_time_s=0.005),
            DatabaseConfig(id="db-1", capacity=4, queue_capacity=10, service_time_s=0.05),
        ],
        edges=[
            EdgeSpec(id="e1", source="src-1", target="app-1"),
            EdgeSpec(id="e2", source="app-1", target="cache-1"),
            EdgeSpec(id="e3", source="cache-1", target="db-1"),
        ],
    )


def test_optimization_finds_validated_recommendation_and_preserves_baseline():
    topo = make_underprovisioned_topology()
    orig_json = topo.model_dump_json()
    cfg = SimulationConfig(duration_s=10.0, warmup_s=1.0, drain_s=1.0, seed=1)
    constraints = OptimizationConstraints(
        max_monthly_cost=Decimal("300.00"),
        max_p95_latency_s=0.5,
        min_throughput_rps=8.0,
        min_success_rate=0.95,
        screening_seeds=3,
        validation_seeds=10,
        max_candidates=12,
        min_p95_samples_per_replication=20,
    )
    res = run_optimization_study(topo, cfg, default_pricing_catalog(), constraints)

    assert topo.model_dump_json() == orig_json  # baseline immutable
    assert res.status == "validated_recommendation"
    assert res.candidates_evaluated <= 12
    assert set(res.screening_seeds).isdisjoint(set(res.validation_seeds))
    assert res.recommended_validation is not None
    assert res.baseline_validation is not None
    assert res.recommended_validation.success_rate.mean is not None
    assert res.recommended_validation.success_rate.mean >= 0.95
    assert res.recommended_topology is not None
    # Cache hit_probability must never be altered
    rec_cache = next(n for n in res.recommended_topology["nodes"] if n["id"] == "cache-1")
    assert rec_cache["hit_probability"] == 0.8


def test_infeasible_constraints_return_no_feasible_configuration():
    topo = make_underprovisioned_topology()
    cfg = SimulationConfig(duration_s=3.0, seed=1)
    constraints = OptimizationConstraints(
        max_monthly_cost=Decimal("1.00"),  # impossible budget
        screening_seeds=2,
        validation_seeds=3,
        max_candidates=6,
    )
    res = run_optimization_study(topo, cfg, default_pricing_catalog(), constraints)
    assert res.status == "no_feasible_configuration"
    assert res.recommended_topology is None


def test_optimization_inconclusive_when_p95_samples_below_1000():
    topo = make_underprovisioned_topology()
    cfg = SimulationConfig(duration_s=5.0, warmup_s=0.5, drain_s=0.5, seed=1)
    # Default min_p95_samples_per_replication=1000; 5s at 10 RPS has ~50 requests -> must be inconclusive.
    constraints = OptimizationConstraints(
        max_monthly_cost=Decimal("300.00"),
        max_p95_latency_s=0.5,
        screening_seeds=2,
        validation_seeds=3,
        max_candidates=6,
    )
    res = run_optimization_study(topo, cfg, default_pricing_catalog(), constraints)
    assert res.status == "inconclusive_validation"
    assert "1000" in res.rationale


def test_incomplete_pricing_aborts_optimization():
    topo = make_underprovisioned_topology()
    cfg = SimulationConfig(duration_s=2.0, seed=1)
    partial_cat = PricingCatalogSpec(
        id="partial",
        rates={"traffic_source": ComponentPriceRate(hourly_base=Decimal("0"))},
    )
    res = run_optimization_study(topo, cfg, partial_cat, OptimizationConstraints())
    assert res.status == "incomplete_pricing"
    assert res.candidates_evaluated == 0
