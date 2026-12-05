from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from stratum.simulation.models import SimulationResult, TopologySpec


class CandidateChange(BaseModel):
    model_config = ConfigDict(frozen=True)

    priority: int
    target_node_id: str
    parameter: str
    current_value: float | int | str
    proposed_value: float | int | str
    rationale: str
    expected_effect: str
    trade_off: str


class BottleneckFinding(BaseModel):
    model_config = ConfigDict(frozen=True)

    component_id: str
    component_type: str
    severity: Literal["critical", "warning"]
    category: str
    title: str
    supporting_metrics: dict[str, float | int | str]
    explanation: str
    trigger_reason: str = ""
    impact: str = ""
    validation_step: str = ""
    recommendations: list[str]
    candidate_changes: list[CandidateChange] = Field(default_factory=list)
    limitations: str


def _downstream_sync_targets(topology: TopologySpec, node_id: str) -> list[str]:
    return [e.target for e in topology.edges if e.source == node_id and e.kind == "sync"]


def detect_bottlenecks(topology: TopologySpec, result: SimulationResult) -> list[BottleneckFinding]:
    """Explainable deterministic bottleneck detector requiring multi-signal evidence."""
    findings: list[BottleneckFinding] = []
    node_map = {n.id: n for n in topology.nodes}
    limitation_note = (
        "Observed simulation finding + heuristic candidate only. Re-simulate to measure actual "
        "impact, or run Optimization for multi-seed statistically validated recommendations."
    )

    for nid, comp in result.components.items():
        node_cfg = node_map.get(nid)
        sync_targets = _downstream_sync_targets(topology, nid)
        downstream_note = (
            f" Scaling {nid} may shift load downstream to {', '.join(sync_targets)}."
            if sync_targets
            else ""
        )

        # 1. Rejection / Buffer Overflow
        if comp.rejected > 0 and comp.arrivals > 0:
            rej_rate = comp.rejected / comp.arrivals
            candidates: list[CandidateChange] = []
            if node_cfg is not None and hasattr(node_cfg, "capacity"):
                cur_cap = int(getattr(node_cfg, "capacity", 1))
                step = max(1, min(cur_cap, 4))
                candidates.append(
                    CandidateChange(
                        priority=1,
                        target_node_id=nid,
                        parameter="capacity",
                        current_value=cur_cap,
                        proposed_value=cur_cap + step,
                        rationale=f"Add {step} concurrent slot(s) to raise service throughput ceiling.",
                        expected_effect="Increases concurrent request handling and reduces queue saturation.",
                        trade_off=(
                            f"Increases modeled infrastructure cost.{downstream_note}"
                        ),
                    )
                )
            if node_cfg is not None and hasattr(node_cfg, "queue_capacity"):
                cur_q = int(getattr(node_cfg, "queue_capacity", 0))
                q_step = max(5, min(max(cur_q, 5), 20))
                candidates.append(
                    CandidateChange(
                        priority=2,
                        target_node_id=nid,
                        parameter="queue_capacity",
                        current_value=cur_q,
                        proposed_value=cur_q + q_step,
                        rationale="Buffer short arrival bursts without immediately dropping requests.",
                        expected_effect="Reduces immediate queue-full rejections for transient bursts.",
                        trade_off=(
                            "Does NOT increase service throughput; larger queues increase waiting time and P95 latency."
                        ),
                    )
                )

            findings.append(
                BottleneckFinding(
                    component_id=nid,
                    component_type=comp.node_type,
                    severity="critical" if rej_rate >= 0.05 else "warning",
                    category="capacity_rejection",
                    title=f"{nid} is rejecting requests due to queue saturation",
                    supporting_metrics={
                        "rejected": comp.rejected,
                        "arrivals": comp.arrivals,
                        "rejection_rate_pct": round(rej_rate * 100, 2),
                        "utilization_pct": round(comp.utilization * 100, 2),
                        "local_service_pct": round(comp.local_service_utilization * 100, 2),
                        "max_queue_length": comp.max_queue_length,
                    },
                    explanation=(
                        f"{nid} rejected {comp.rejected} of {comp.arrivals} arrivals "
                        f"({rej_rate * 100:.1f}%) at {comp.utilization * 100:.1f}% occupancy."
                    ),
                    trigger_reason=(
                        f"Triggered because {nid} recorded {comp.rejected} queue-full rejections "
                        f"({rej_rate * 100:.1f}% of arrivals, threshold > 0)."
                    ),
                    impact=(
                        f"Degrades availability ({comp.rejected} dropped requests) and inflates "
                        f"queueing delay (max queue {comp.max_queue_length})."
                    ),
                    validation_step=(
                        "Apply a candidate change to a new draft/version, re-run with the same "
                        "duration and seed, and compare rejection rate, P95 latency, and cost."
                    ),
                    recommendations=[
                        f"Increase concurrency capacity on {nid} to raise throughput.{downstream_note}",
                        f"Increase queue_capacity on {nid} only to absorb bursts (does not add throughput).",
                    ],
                    candidate_changes=candidates,
                    limitations=limitation_note,
                )
            )
            continue

        # 2. High utilization WITH queue waiting evidence (high utilization alone is insufficient)
        if comp.utilization >= 0.80 and comp.mean_queue_wait_s > 0.01:
            downstream_blocked = (
                comp.utilization - comp.local_service_utilization >= 0.25 and len(sync_targets) > 0
            )
            candidates = []
            if node_cfg is not None and hasattr(node_cfg, "capacity"):
                cur_cap = int(getattr(node_cfg, "capacity", 1))
                step = max(1, min(cur_cap, 2))
                candidates.append(
                    CandidateChange(
                        priority=1,
                        target_node_id=nid,
                        parameter="capacity",
                        current_value=cur_cap,
                        proposed_value=cur_cap + step,
                        rationale=(
                            f"Occupancy ({comp.utilization * 100:.1f}%) >= 80% with "
                            f"{comp.mean_queue_wait_s * 1000:.1f} ms mean queue wait."
                        ),
                        expected_effect="Reduces queue wait time and lowers tail latency.",
                        trade_off=f"Increases modeled cost.{downstream_note}",
                    )
                )

            findings.append(
                BottleneckFinding(
                    component_id=nid,
                    component_type=comp.node_type,
                    severity="critical" if comp.utilization >= 0.92 else "warning",
                    category="saturation_queueing",
                    title=f"{nid} is saturated with significant queueing delay",
                    supporting_metrics={
                        "utilization_pct": round(comp.utilization * 100, 2),
                        "local_service_pct": round(comp.local_service_utilization * 100, 2),
                        "mean_queue_wait_ms": round(comp.mean_queue_wait_s * 1000, 2),
                        "max_queue_length": comp.max_queue_length,
                    },
                    explanation=(
                        f"{nid} reached {comp.utilization * 100:.1f}% occupancy "
                        f"({comp.local_service_utilization * 100:.1f}% local service) with "
                        f"{comp.mean_queue_wait_s * 1000:.1f} ms average queue wait "
                        f"(max queue {comp.max_queue_length})."
                    ),
                    trigger_reason=(
                        "Triggered because occupancy >= 80% AND mean queue wait > 10 ms."
                    ),
                    impact=(
                        "Increases request latency and leaves minimal headroom for arrival bursts."
                    ),
                    validation_step=(
                        "Re-simulate with identical workload/seed and verify P95 latency and occupancy drop."
                    ),
                    recommendations=[
                        (
                            f"Inspect downstream synchronous dependency ({', '.join(sync_targets)}): "
                            f"local service is {comp.local_service_utilization * 100:.1f}% vs "
                            f"{comp.utilization * 100:.1f}% total occupancy."
                            if downstream_blocked
                            else f"Increase concurrency slots or reduce service_time_s on {nid}.{downstream_note}"
                        ),
                    ],
                    candidate_changes=candidates,
                    limitations=limitation_note,
                )
            )

    # 3. Load Balancer routing imbalance
    for lb_id, lb in result.load_balancer_metrics.items():
        counts = list(lb.routed_per_target.values())
        if len(counts) >= 2 and sum(counts) >= 10:
            mx, mn = max(counts), min(counts)
            if mx > 0 and (mx - mn) / sum(counts) >= 0.35:
                lb_cfg = node_map.get(lb_id)
                cur_strat = str(getattr(lb_cfg, "strategy", "round_robin")) if lb_cfg else "round_robin"
                candidates = []
                if cur_strat != "least_outstanding":
                    candidates.append(
                        CandidateChange(
                            priority=1,
                            target_node_id=lb_id,
                            parameter="strategy",
                            current_value=cur_strat,
                            proposed_value="least_outstanding",
                            rationale="Route incoming requests to the target with fewest active/queued items.",
                            expected_effect="Balances load across heterogeneous or recovering app servers.",
                            trade_off="Zero added infrastructure cost; assumes target capacities are healthy.",
                        )
                    )
                findings.append(
                    BottleneckFinding(
                        component_id=lb_id,
                        component_type="load_balancer",
                        severity="warning",
                        category="routing_imbalance",
                        title=f"{lb_id} exhibits traffic routing imbalance",
                        supporting_metrics={
                            "max_target_requests": mx,
                            "min_target_requests": mn,
                            "total_routed": sum(counts),
                        },
                        explanation=(
                            f"Target request distribution is skewed ({mn} to {mx} across "
                            f"{len(counts)} targets)."
                        ),
                        trigger_reason=(
                            "Triggered because (max_target - min_target) / total_routed >= 35%."
                        ),
                        impact="One backend saturates prematurely while sibling targets remain underutilized.",
                        validation_step="Re-simulate and inspect per-target routed counts.",
                        recommendations=[
                            "Switch Load Balancer strategy to least_outstanding or verify target health/weights.",
                        ],
                        candidate_changes=candidates,
                        limitations=limitation_note,
                    )
                )

    # 4. Async queue backlog
    am = result.async_metrics
    if am.accepted_jobs > 0 and (am.unfinished_jobs > 0 or am.rejected_submissions > 0):
        candidates = []
        for n in topology.nodes:
            if n.type == "background_worker":
                cur_cap = int(getattr(n, "capacity", 1))
                step = max(1, min(cur_cap, 2))
                candidates.append(
                    CandidateChange(
                        priority=1,
                        target_node_id=n.id,
                        parameter="capacity",
                        current_value=cur_cap,
                        proposed_value=cur_cap + step,
                        rationale="Increase Background Worker concurrency to drain async queue backlog faster.",
                        expected_effect="Reduces unfinished async jobs and queue backlog.",
                        trade_off="Increases worker cost and write load on any downstream Database.",
                    )
                )
        findings.append(
            BottleneckFinding(
                component_id="async_pipeline",
                component_type="message_queue",
                severity="critical" if am.rejected_submissions > 0 else "warning",
                category="async_backlog",
                title="Asynchronous worker pipeline has backlog or rejected submissions",
                supporting_metrics={
                    "accepted_jobs": am.accepted_jobs,
                    "completed_jobs": am.completed_jobs,
                    "rejected_submissions": am.rejected_submissions,
                    "unfinished_jobs": am.unfinished_jobs,
                    "queue_backlog": am.queue_backlog,
                },
                explanation=(
                    f"{am.unfinished_jobs} accepted jobs remained unfinished and "
                    f"{am.rejected_submissions} submissions were rejected."
                ),
                trigger_reason="Triggered because async jobs remained unfinished or queue submissions were rejected.",
                impact="Delays background processing and risks dropping async events when the queue fills.",
                validation_step="Re-simulate and confirm queue_backlog and rejected_submissions decrease.",
                recommendations=[
                    "Increase Background Worker concurrency or reduce worker job service time.",
                    "Increase Message Queue capacity if bursty async spikes occur.",
                ],
                candidate_changes=candidates,
                limitations=limitation_note,
            )
        )

    return findings
