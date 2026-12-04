from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from stratum.cost import PricingCatalogSpec, estimate_architecture_cost
from stratum.simulation import (
    AppServerConfig,
    BackgroundWorkerConfig,
    CacheConfig,
    DatabaseConfig,
    LoadBalancerConfig,
    SimulationConfig,
    TopologySpec,
    run_simulation,
)
from stratum.simulation.validation_analytics import MetricCI, compute_ci_95

OptimizationStatus = Literal[
    "validated_recommendation",
    "inconclusive_validation",
    "no_feasible_configuration",
    "incomplete_pricing",
]


class OptimizationConstraints(BaseModel):
    model_config = ConfigDict(frozen=True)

    max_monthly_cost: Decimal | None = Field(default=None, gt=Decimal("0"))
    max_p95_latency_s: float | None = Field(default=None, gt=0.0)
    min_throughput_rps: float | None = Field(default=None, gt=0.0)
    min_success_rate: float | None = Field(default=None, gt=0.0, le=1.0)
    screening_seeds: int = Field(default=3, ge=1, le=10)
    validation_seeds: int = Field(default=20, ge=3, le=50)
    max_candidates: int = Field(default=24, ge=2, le=60)
    base_seed: int = Field(default=5000, ge=0)
    min_p95_samples_per_replication: int = Field(default=1000, ge=1)


class CandidateEvaluation(BaseModel):
    model_config = ConfigDict(frozen=True)

    candidate_id: str
    label: str
    is_baseline: bool
    is_selected: bool
    feasible_screening: bool
    monthly_cost: float
    mean_p95_latency_s: float | None
    mean_throughput_rps: float
    mean_success_rate: float | None
    topology_snapshot: dict


class ValidationComparison(BaseModel):
    model_config = ConfigDict(frozen=True)

    seeds: list[int]
    monthly_cost: str
    p95_latency_s: MetricCI
    throughput_rps: MetricCI
    success_rate: MetricCI


class OptimizationStudyResult(BaseModel):
    model_config = ConfigDict(frozen=True)

    status: OptimizationStatus
    rationale: str
    limitations: str
    screening_seeds: list[int]
    validation_seeds: list[int]
    candidates_evaluated: int
    candidates: list[CandidateEvaluation]
    baseline_validation: ValidationComparison | None = None
    recommended_validation: ValidationComparison | None = None
    recommended_topology: dict | None = None


def _clone_with_patch(topology: TopologySpec, patches: dict[str, dict]) -> TopologySpec:
    new_nodes = []
    for node in topology.nodes:
        if node.id in patches:
            new_nodes.append(node.model_copy(update=patches[node.id]))
        else:
            new_nodes.append(node)
    return topology.model_copy(update={"nodes": new_nodes})


def generate_bounded_candidates(
    topology: TopologySpec, max_candidates: int
) -> list[tuple[str, str, TopologySpec]]:
    """Deterministically generate bounded configuration candidates without mutating baseline."""
    candidates: list[tuple[str, str, TopologySpec]] = [("cand-00", "Baseline", topology)]
    seen_dumps: set[str] = {topology.model_dump_json()}

    apps = [n for n in topology.nodes if isinstance(n, AppServerConfig)]
    dbs = [n for n in topology.nodes if isinstance(n, DatabaseConfig)]
    caches = [n for n in topology.nodes if isinstance(n, CacheConfig)]
    lbs = [n for n in topology.nodes if isinstance(n, LoadBalancerConfig)]
    workers = [n for n in topology.nodes if isinstance(n, BackgroundWorkerConfig)]

    idx = 1

    def add_cand(label: str, topo: TopologySpec) -> None:
        nonlocal idx
        if len(candidates) >= max_candidates:
            return
        dump = topo.model_dump_json()
        if dump not in seen_dumps:
            seen_dumps.add(dump)
            candidates.append((f"cand-{idx:02d}", label, topo))
            idx += 1

    # 1. AppServer capacity variations
    for cap in (1, 2, 4, 8):
        if apps:
            add_cand(f"App cap={cap}", _clone_with_patch(topology, {a.id: {"capacity": cap} for a in apps}))

    # 2. Database capacity variations
    for cap in (1, 2, 4, 8):
        if dbs:
            add_cand(f"DB cap={cap}", _clone_with_patch(topology, {d.id: {"capacity": cap} for d in dbs}))

    # 3. Joint App + DB scaling
    for app_c, db_c in ((2, 2), (4, 2), (4, 4), (8, 4)):
        if apps and dbs:
            patches = {a.id: {"capacity": app_c} for a in apps}
            patches.update({d.id: {"capacity": db_c} for d in dbs})
            add_cand(f"App={app_c}, DB={db_c}", _clone_with_patch(topology, patches))

    # 4. Cache capacity variations (hit_probability is NEVER altered)
    for cap in (20, 50, 100):
        if caches:
            add_cand(f"Cache cap={cap}", _clone_with_patch(topology, {c.id: {"capacity": cap} for c in caches}))

    # 5. LoadBalancer strategy variations
    for strat in ("round_robin", "least_outstanding"):
        if lbs:
            add_cand(f"LB={strat}", _clone_with_patch(topology, {lb.id: {"strategy": strat} for lb in lbs}))

    # 6. BackgroundWorker capacity variations
    for cap in (1, 2, 4, 8):
        if workers:
            add_cand(f"Worker cap={cap}", _clone_with_patch(topology, {w.id: {"capacity": cap} for w in workers}))

    return candidates


def _satisfies_constraints(
    cost_dec: Decimal,
    p95: float | None,
    throughput: float,
    success_rate: float | None,
    c: OptimizationConstraints,
) -> bool:
    if c.max_monthly_cost is not None and cost_dec > c.max_monthly_cost:
        return False
    if c.max_p95_latency_s is not None:
        if p95 is None or p95 > c.max_p95_latency_s:
            return False
    if c.min_throughput_rps is not None and throughput < c.min_throughput_rps:
        return False
    if c.min_success_rate is not None:
        if success_rate is None or success_rate < c.min_success_rate:
            return False
    return True


def run_optimization_study(
    topology: TopologySpec,
    base_config: SimulationConfig,
    catalog: PricingCatalogSpec,
    constraints: OptimizationConstraints,
) -> OptimizationStudyResult:
    # Verify complete pricing on baseline first
    base_res = run_simulation(topology, base_config)
    base_cost = estimate_architecture_cost(topology, base_res, catalog)
    limitations = (
        "Bounded deterministic search evaluates local capacity and routing variations only; "
        "it does not claim global optimality or alter cache hit probability."
    )
    if base_cost.status == "incomplete" or base_cost.monthly_estimated_cost is None:
        return OptimizationStudyResult(
            status="incomplete_pricing",
            rationale=f"Missing pricing rates for: {', '.join(base_cost.missing_component_types)}.",
            limitations=limitations,
            screening_seeds=[],
            validation_seeds=[],
            candidates_evaluated=0,
            candidates=[],
        )

    screening_seeds = [constraints.base_seed + i for i in range(constraints.screening_seeds)]
    validation_seeds = [constraints.base_seed + 10_000 + i for i in range(constraints.validation_seeds)]

    raw_candidates = generate_bounded_candidates(topology, constraints.max_candidates)
    screened: list[tuple[str, str, TopologySpec, Decimal, float | None, float, float | None, bool]] = []

    for cid, label, cand_topo in raw_candidates:
        p95s: list[float] = []
        tputs: list[float] = []
        srates: list[float] = []
        costs: list[Decimal] = []

        for s in screening_seeds:
            cfg = base_config.model_copy(update={"seed": s, "record_time_series": False, "record_trace": False})
            r = run_simulation(cand_topo, cfg)
            c_est = estimate_architecture_cost(cand_topo, r, catalog)
            if r.p95_latency_s is not None:
                p95s.append(r.p95_latency_s)
            tputs.append(r.throughput_rps)
            if r.success_rate is not None:
                srates.append(r.success_rate)
            if c_est.monthly_estimated_cost is not None:
                costs.append(Decimal(c_est.monthly_estimated_cost))

        mean_cost = sum(costs) / Decimal(len(costs))
        mean_p95 = sum(p95s) / len(p95s) if p95s else None
        mean_tput = sum(tputs) / len(tputs)
        mean_sr = sum(srates) / len(srates) if srates else None
        feasible = _satisfies_constraints(mean_cost, mean_p95, mean_tput, mean_sr, constraints)
        screened.append((cid, label, cand_topo, mean_cost, mean_p95, mean_tput, mean_sr, feasible))

    feasible_cands = [item for item in screened if item[7]]
    if not feasible_cands:
        cand_outs = [
            CandidateEvaluation(
                candidate_id=cid,
                label=label,
                is_baseline=(cid == "cand-00"),
                is_selected=False,
                feasible_screening=feas,
                monthly_cost=float(m_cost),
                mean_p95_latency_s=m_p95,
                mean_throughput_rps=m_tput,
                mean_success_rate=m_sr,
                topology_snapshot=ctopo.model_dump(),
            )
            for cid, label, ctopo, m_cost, m_p95, m_tput, m_sr, feas in screened
        ]
        return OptimizationStudyResult(
            status="no_feasible_configuration",
            rationale="No bounded candidate satisfied all constraints during screening.",
            limitations=limitations,
            screening_seeds=screening_seeds,
            validation_seeds=validation_seeds,
            candidates_evaluated=len(screened),
            candidates=cand_outs,
        )

    # Select lowest-cost feasible candidate (tie-break by lowest P95 latency)
    selected = min(
        feasible_cands,
        key=lambda item: (item[3], item[4] if item[4] is not None else float("inf")),
    )
    sel_id, sel_label, sel_topo = selected[0], selected[1], selected[2]

    cand_outs = [
        CandidateEvaluation(
            candidate_id=cid,
            label=label,
            is_baseline=(cid == "cand-00"),
            is_selected=(cid == sel_id),
            feasible_screening=feas,
            monthly_cost=float(m_cost),
            mean_p95_latency_s=m_p95,
            mean_throughput_rps=m_tput,
            mean_success_rate=m_sr,
            topology_snapshot=ctopo.model_dump(),
        )
        for cid, label, ctopo, m_cost, m_p95, m_tput, m_sr, feas in screened
    ]

    # Stage 2: fresh independent validation seeds on baseline and finalist
    def validate_20(ctopo: TopologySpec) -> tuple[ValidationComparison, int, bool]:
        p95_vals: list[float] = []
        tput_vals: list[float] = []
        sr_vals: list[float] = []
        cost_vals: list[Decimal] = []
        min_succ: int | None = None
        all_runs_ok = True
        for s in validation_seeds:
            cfg = base_config.model_copy(update={"seed": s, "record_time_series": False, "record_trace": False})
            r = run_simulation(ctopo, cfg)
            c_est = estimate_architecture_cost(ctopo, r, catalog)
            if min_succ is None or r.successful < min_succ:
                min_succ = r.successful
            if r.p95_latency_s is not None:
                p95_vals.append(r.p95_latency_s)
            tput_vals.append(r.throughput_rps)
            if r.success_rate is not None:
                sr_vals.append(r.success_rate)
            if c_est.monthly_estimated_cost is not None:
                cost_vals.append(Decimal(c_est.monthly_estimated_cost))
            if c_est.monthly_estimated_cost is None or not _satisfies_constraints(
                Decimal(c_est.monthly_estimated_cost),
                r.p95_latency_s,
                r.throughput_rps,
                r.success_rate,
                constraints,
            ):
                all_runs_ok = False
        mean_cost_dec = sum(cost_vals) / Decimal(len(cost_vals))
        return (
            ValidationComparison(
                seeds=validation_seeds,
                monthly_cost=f"{mean_cost_dec:.2f}",
                p95_latency_s=compute_ci_95(p95_vals),
                throughput_rps=compute_ci_95(tput_vals),
                success_rate=compute_ci_95(sr_vals),
            ),
            min_succ or 0,
            all_runs_ok,
        )

    base_val, _, _ = validate_20(topology)
    rec_val, rec_min_succ, rec_all_runs_ok = validate_20(sel_topo)

    p95_samples_ok = (
        constraints.max_p95_latency_s is None
        or rec_min_succ >= constraints.min_p95_samples_per_replication
    )
    # Require >=min_p95_samples_per_replication, all-run satisfaction, and simultaneous 95% CI bounds
    rec_ok = (
        p95_samples_ok
        and rec_all_runs_ok
        and rec_val.p95_latency_s.n >= min(3, len(validation_seeds))
        and _satisfies_constraints(
            Decimal(rec_val.monthly_cost),
            rec_val.p95_latency_s.ci_upper if constraints.max_p95_latency_s is not None else rec_val.p95_latency_s.mean,
            rec_val.throughput_rps.ci_lower
            if (constraints.min_throughput_rps is not None and rec_val.throughput_rps.ci_lower is not None)
            else (rec_val.throughput_rps.mean or 0.0),
            rec_val.success_rate.ci_lower if constraints.min_success_rate is not None else rec_val.success_rate.mean,
            constraints,
        )
    )
    final_status: OptimizationStatus = "validated_recommendation" if rec_ok else "inconclusive_validation"
    if rec_ok:
        rationale = (
            f"Selected {sel_label} (${rec_val.monthly_cost}/mo) validated across {len(validation_seeds)} fresh seeds."
        )
    elif not p95_samples_ok:
        rationale = (
            f"Selected {sel_label} failed P95 sample floor: min {rec_min_succ} successful requests/replication "
            f"< {constraints.min_p95_samples_per_replication} required."
        )
    else:
        rationale = (
            f"Selected {sel_label} passed screening but failed fresh {len(validation_seeds)}-seed "
            f"simultaneous CI or per-run constraint validation."
        )

    return OptimizationStudyResult(
        status=final_status,
        rationale=rationale,
        limitations=limitations,
        screening_seeds=screening_seeds,
        validation_seeds=validation_seeds,
        candidates_evaluated=len(screened),
        candidates=cand_outs,
        baseline_validation=base_val,
        recommended_validation=rec_val,
        recommended_topology=sel_topo.model_dump(),
    )
