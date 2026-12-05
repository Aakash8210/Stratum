from decimal import Decimal

from stratum.bottlenecks import detect_bottlenecks
from stratum.cost import (
    ComponentPriceRate,
    PricingCatalogSpec,
    default_pricing_catalog,
    estimate_architecture_cost,
)
from stratum.simulation import (
    AppServerConfig,
    DatabaseConfig,
    EdgeSpec,
    SimulationConfig,
    TopologySpec,
    TrafficSourceConfig,
    run_simulation,
)


def make_slice(rate_rps: float = 2.0, app_cap: int = 1, app_q: int = 5, app_svc: float = 0.1):
    topo = TopologySpec(
        nodes=[
            TrafficSourceConfig(id="src", rate_rps=rate_rps),
            AppServerConfig(id="app", capacity=app_cap, queue_capacity=app_q, service_time_s=app_svc),
            DatabaseConfig(id="db", capacity=1, queue_capacity=5, service_time_s=0.1),
        ],
        edges=[
            EdgeSpec(id="e1", source="src", target="app"),
            EdgeSpec(id="e2", source="app", target="db"),
        ],
    )
    return topo


def test_decimal_cost_calculation_and_730h_projection():
    topo = make_slice(rate_rps=2.0, app_cap=2, app_svc=0.05)
    res = run_simulation(topo, SimulationConfig(duration_s=5.0, seed=1))
    catalog = default_pricing_catalog()
    cost = estimate_architecture_cost(topo, res, catalog)

    assert cost.status == "complete"
    assert cost.currency == "USD"
    assert cost.monthly_hours == "730"
    assert cost.hourly_total_cost is not None
    assert cost.monthly_estimated_cost is not None
    assert cost.cost_per_successful_request is not None

    # Exact manual check for provisioned hourly:
    # app (2 slots): 0.020 + 2 * 0.015 = 0.050
    # db (1 slot):   0.080 + 1 * 0.025 = 0.105
    # total provisioned = 0.155 USD/hr; 0.155 * 730 = 113.15 USD/mo (+ tiny usage cost)
    assert Decimal(cost.hourly_total_cost) >= Decimal("0.1550")
    assert Decimal(cost.monthly_estimated_cost) >= Decimal("113.15")


def test_missing_price_produces_incomplete_not_zero():
    topo = make_slice()
    res = run_simulation(topo, SimulationConfig(duration_s=2.0, seed=1))
    partial_catalog = PricingCatalogSpec(
        id="partial",
        rates={
            "traffic_source": ComponentPriceRate(hourly_base=Decimal("0")),
            "app_server": ComponentPriceRate(hourly_base=Decimal("0.02")),
            # database intentionally missing!
        },
    )
    cost = estimate_architecture_cost(topo, res, partial_catalog)
    assert cost.status == "incomplete"
    assert "database" in cost.missing_component_types
    assert cost.hourly_total_cost is None
    assert cost.monthly_estimated_cost is None
    assert cost.cost_per_successful_request is None


def test_zero_success_has_null_cost_per_successful_request():
    topo = make_slice(rate_rps=0.0)
    res = run_simulation(topo, SimulationConfig(duration_s=2.0, seed=1))
    assert res.successful == 0
    cost = estimate_architecture_cost(topo, res, default_pricing_catalog())
    assert cost.status == "complete"
    assert cost.cost_per_successful_request is None


def test_bottleneck_detector_normal_vs_overloaded():
    # Normal uncongested -> no bottlenecks
    topo_ok = make_slice(rate_rps=2.0, app_cap=2, app_q=5, app_svc=0.05)
    res_ok = run_simulation(topo_ok, SimulationConfig(duration_s=5.0, seed=1))
    assert detect_bottlenecks(topo_ok, res_ok) == []

    # Overloaded -> rejections detected with supporting evidence
    topo_bad = make_slice(rate_rps=20.0, app_cap=1, app_q=1, app_svc=0.5)
    res_bad = run_simulation(topo_bad, SimulationConfig(duration_s=2.0, seed=1))
    findings = detect_bottlenecks(topo_bad, res_bad)
    assert len(findings) >= 1
    assert findings[0].component_id == "app"
    assert findings[0].category == "capacity_rejection"
    assert float(findings[0].supporting_metrics["rejected"]) > 0
    # Structured evidence & candidate changes (backward-compatible fields)
    assert findings[0].trigger_reason
    assert findings[0].impact
    assert findings[0].validation_step
    assert len(findings[0].candidate_changes) >= 2
    priorities = [c.priority for c in findings[0].candidate_changes]
    assert priorities == sorted(priorities)
    # App server rejection should warn about downstream DB pressure when capacity increases
    assert any("downstream" in c.trade_off.lower() or "db" in c.trade_off.lower() for c in findings[0].candidate_changes)
    # Candidate changes include concrete field patches
    cap_patch = next((c for c in findings[0].candidate_changes if c.parameter == "capacity"), None)
    assert cap_patch is not None
    assert cap_patch.current_value == 1
    assert int(cap_patch.proposed_value) > 1


def test_bottleneck_database_utilization_and_serialization():
    # High-utilization database without rejections still yields structured findings
    topo = TopologySpec(
        nodes=[
            TrafficSourceConfig(id="src", rate_rps=12.0),
            AppServerConfig(id="app", capacity=10, queue_capacity=20, service_time_s=0.01),
            DatabaseConfig(id="db", capacity=1, queue_capacity=50, service_time_s=0.1),
        ],
        edges=[
            EdgeSpec(id="e1", source="src", target="app", kind="sync"),
            EdgeSpec(id="e2", source="app", target="db", kind="sync"),
        ],
    )
    res = run_simulation(topo, SimulationConfig(duration_s=4.0, seed=7))
    findings = detect_bottlenecks(topo, res)
    assert len(findings) >= 1
    db_findings = [f for f in findings if f.component_id == "db"]
    assert len(db_findings) >= 1
    dumped = db_findings[0].model_dump(mode="json")
    assert "trigger_reason" in dumped
    assert "candidate_changes" in dumped
    assert isinstance(dumped["candidate_changes"], list)
    assert len(dumped["candidate_changes"]) >= 1
