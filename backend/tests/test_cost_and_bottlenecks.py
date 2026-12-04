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
