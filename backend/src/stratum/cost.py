from decimal import ROUND_HALF_UP, Decimal
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from stratum.simulation.models import (
    AppServerConfig,
    BackgroundWorkerConfig,
    CacheConfig,
    DatabaseConfig,
    LoadBalancerConfig,
    SimulationResult,
    TopologySpec,
)

MONEY_QUANT = Decimal("0.0001")
DISPLAY_QUANT = Decimal("0.01")


class ComponentPriceRate(BaseModel):
    model_config = ConfigDict(frozen=True)

    hourly_base: Decimal = Field(ge=Decimal("0"))
    hourly_per_slot: Decimal = Field(default=Decimal("0"), ge=Decimal("0"))
    per_million_requests: Decimal = Field(default=Decimal("0"), ge=Decimal("0"))
    billing_unit: str = "slot-hour + 1M req"


class PricingCatalogSpec(BaseModel):
    model_config = ConfigDict(frozen=True)

    id: str = "default-illustrative-v1"
    version: int = 1
    name: str = "Illustrative Provider-Neutral Reference"
    currency: str = "USD"
    source: str = "STRATUM Illustrative Educational Reference (Not a live cloud quote)"
    effective_date: str = "2026-12-01"
    region: str = "provider-neutral"
    monthly_hours: Decimal = Field(default=Decimal("730"), gt=Decimal("0"))
    rates: dict[str, ComponentPriceRate]


def default_pricing_catalog() -> PricingCatalogSpec:
    return PricingCatalogSpec(
        rates={
            "traffic_source": ComponentPriceRate(
                hourly_base=Decimal("0"),
                hourly_per_slot=Decimal("0"),
                per_million_requests=Decimal("0"),
                billing_unit="external workload (unbilled)",
            ),
            "load_balancer": ComponentPriceRate(
                hourly_base=Decimal("0.025"),
                hourly_per_slot=Decimal("0"),
                per_million_requests=Decimal("0.80"),
                billing_unit="LB-hour + 1M requests",
            ),
            "app_server": ComponentPriceRate(
                hourly_base=Decimal("0.020"),
                hourly_per_slot=Decimal("0.015"),
                per_million_requests=Decimal("0.20"),
                billing_unit="instance + slot-hour + 1M requests",
            ),
            "database": ComponentPriceRate(
                hourly_base=Decimal("0.080"),
                hourly_per_slot=Decimal("0.025"),
                per_million_requests=Decimal("0.50"),
                billing_unit="node + pool-slot-hour + 1M queries",
            ),
            "cache": ComponentPriceRate(
                hourly_base=Decimal("0.030"),
                hourly_per_slot=Decimal("0.002"),
                per_million_requests=Decimal("0.10"),
                billing_unit="node + slot-hour + 1M lookups",
            ),
            "message_queue": ComponentPriceRate(
                hourly_base=Decimal("0.010"),
                hourly_per_slot=Decimal("0"),
                per_million_requests=Decimal("0.40"),
                billing_unit="queue-hour + 1M messages",
            ),
            "background_worker": ComponentPriceRate(
                hourly_base=Decimal("0.015"),
                hourly_per_slot=Decimal("0.012"),
                per_million_requests=Decimal("0.10"),
                billing_unit="worker + slot-hour + 1M jobs",
            ),
        }
    )


class ComponentCostBreakdown(BaseModel):
    model_config = ConfigDict(frozen=True)

    node_id: str
    node_type: str
    provisioned_slots: int
    observed_utilization: float | None
    pricing_available: bool
    hourly_provisioned_cost: str | None
    hourly_usage_cost: str | None
    hourly_total_cost: str | None
    monthly_estimated_cost: str | None
    period_cost: str | None


class CostEstimateResult(BaseModel):
    model_config = ConfigDict(frozen=True)

    status: Literal["complete", "incomplete"]
    currency: str
    catalog_id: str
    catalog_version: int
    source: str
    effective_date: str
    monthly_hours: str
    missing_component_types: list[str]
    hourly_total_cost: str | None
    monthly_estimated_cost: str | None
    period_cost: str | None
    cost_per_successful_request: str | None
    components: list[ComponentCostBreakdown]


def _slots_for_node(node) -> int:
    if isinstance(node, AppServerConfig):
        return node.effective_capacity
    if isinstance(node, (DatabaseConfig, CacheConfig, BackgroundWorkerConfig, LoadBalancerConfig)):
        return node.capacity
    return 0


def estimate_architecture_cost(
    topology: TopologySpec,
    result: SimulationResult,
    catalog: PricingCatalogSpec,
) -> CostEstimateResult:
    duration_h = Decimal(str(result.duration_s)) / Decimal("3600")
    monthly_hours = catalog.monthly_hours
    missing_types: list[str] = []
    comp_breakdowns: list[ComponentCostBreakdown] = []

    total_hourly = Decimal("0")
    total_monthly = Decimal("0")
    total_period = Decimal("0")

    for node in topology.nodes:
        rate = catalog.rates.get(node.type)
        slots = _slots_for_node(node)
        comp_metric = result.components.get(node.id)
        util = comp_metric.utilization if comp_metric else None

        if rate is None:
            if node.type not in missing_types:
                missing_types.append(node.type)
            comp_breakdowns.append(
                ComponentCostBreakdown(
                    node_id=node.id,
                    node_type=node.type,
                    provisioned_slots=slots,
                    observed_utilization=util,
                    pricing_available=False,
                    hourly_provisioned_cost=None,
                    hourly_usage_cost=None,
                    hourly_total_cost=None,
                    monthly_estimated_cost=None,
                    period_cost=None,
                )
            )
            continue

        prov_hourly = rate.hourly_base + (rate.hourly_per_slot * Decimal(slots))
        arrivals = comp_metric.arrivals if comp_metric else 0
        req_per_hour = (Decimal(arrivals) / duration_h) if duration_h > 0 else Decimal("0")
        usage_hourly = (req_per_hour / Decimal("1000000")) * rate.per_million_requests
        node_hourly = prov_hourly + usage_hourly
        node_monthly = node_hourly * monthly_hours
        node_period = node_hourly * duration_h

        total_hourly += node_hourly
        total_monthly += node_monthly
        total_period += node_period

        comp_breakdowns.append(
            ComponentCostBreakdown(
                node_id=node.id,
                node_type=node.type,
                provisioned_slots=slots,
                observed_utilization=util,
                pricing_available=True,
                hourly_provisioned_cost=str(prov_hourly.quantize(MONEY_QUANT, rounding=ROUND_HALF_UP)),
                hourly_usage_cost=str(usage_hourly.quantize(MONEY_QUANT, rounding=ROUND_HALF_UP)),
                hourly_total_cost=str(node_hourly.quantize(MONEY_QUANT, rounding=ROUND_HALF_UP)),
                monthly_estimated_cost=str(node_monthly.quantize(DISPLAY_QUANT, rounding=ROUND_HALF_UP)),
                period_cost=str(node_period.quantize(MONEY_QUANT, rounding=ROUND_HALF_UP)),
            )
        )

    is_complete = len(missing_types) == 0
    cost_per_success: str | None = None
    if is_complete and result.successful > 0:
        cps = total_period / Decimal(result.successful)
        cost_per_success = str(cps.quantize(Decimal("0.000001"), rounding=ROUND_HALF_UP))

    return CostEstimateResult(
        status="complete" if is_complete else "incomplete",
        currency=catalog.currency,
        catalog_id=catalog.id,
        catalog_version=catalog.version,
        source=catalog.source,
        effective_date=catalog.effective_date,
        monthly_hours=str(monthly_hours),
        missing_component_types=missing_types,
        hourly_total_cost=(
            str(total_hourly.quantize(MONEY_QUANT, rounding=ROUND_HALF_UP)) if is_complete else None
        ),
        monthly_estimated_cost=(
            str(total_monthly.quantize(DISPLAY_QUANT, rounding=ROUND_HALF_UP)) if is_complete else None
        ),
        period_cost=(
            str(total_period.quantize(MONEY_QUANT, rounding=ROUND_HALF_UP)) if is_complete else None
        ),
        cost_per_successful_request=cost_per_success,
        components=comp_breakdowns,
    )
