from typing import Literal

from pydantic import BaseModel, ConfigDict

from stratum.simulation.models import SimulationResult, TopologySpec


class BottleneckFinding(BaseModel):
    model_config = ConfigDict(frozen=True)

    component_id: str
    component_type: str
    severity: Literal["critical", "warning"]
    category: str
    title: str
    supporting_metrics: dict[str, float | int | str]
    explanation: str
    recommendations: list[str]
    limitations: str


def detect_bottlenecks(topology: TopologySpec, result: SimulationResult) -> list[BottleneckFinding]:
    """Explainable deterministic bottleneck detector requiring multi-signal evidence."""
    findings: list[BottleneckFinding] = []
    limitation_note = (
        "Recommendations are derived from modeled simulation evidence and require "
        "re-simulation to verify quantitative impact."
    )

    for nid, comp in result.components.items():
        # 1. Rejection / Buffer Overflow
        if comp.rejected > 0 and comp.arrivals > 0:
            rej_rate = comp.rejected / comp.arrivals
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
                        "max_queue_length": comp.max_queue_length,
                    },
                    explanation=(
                        f"{nid} rejected {comp.rejected} of {comp.arrivals} arrivals "
                        f"({rej_rate * 100:.1f}%) at {comp.utilization * 100:.1f}% occupancy."
                    ),
                    recommendations=[
                        f"Increase concurrency capacity or waiting buffer on {nid}.",
                        "Scale horizontally behind a Load Balancer if this is an App Server.",
                    ],
                    limitations=limitation_note,
                )
            )
            continue

        # 2. High utilization WITH queue waiting evidence (high utilization alone is insufficient)
        if comp.utilization >= 0.80 and comp.mean_queue_wait_s > 0.01:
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
                        f"{nid} reached {comp.utilization * 100:.1f}% occupancy with "
                        f"{comp.mean_queue_wait_s * 1000:.1f} ms average queue wait "
                        f"(max queue {comp.max_queue_length})."
                    ),
                    recommendations=[
                        f"Increase concurrency slots or reduce service time on {nid}.",
                        "If local service utilization is much lower than total occupancy, inspect downstream synchronous dependencies.",
                    ],
                    limitations=limitation_note,
                )
            )

    # 3. Load Balancer routing imbalance
    for lb_id, lb in result.load_balancer_metrics.items():
        counts = list(lb.routed_per_target.values())
        if len(counts) >= 2 and sum(counts) >= 10:
            mx, mn = max(counts), min(counts)
            if mx > 0 and (mx - mn) / sum(counts) >= 0.35:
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
                        recommendations=[
                            "Verify routing weights or switch to least_outstanding strategy.",
                            "Check whether one target experienced an outage during the run.",
                        ],
                        limitations=limitation_note,
                    )
                )

    # 4. Async queue backlog
    am = result.async_metrics
    if am.accepted_jobs > 0 and (am.unfinished_jobs > 0 or am.rejected_submissions > 0):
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
                recommendations=[
                    "Increase Background Worker concurrency or reduce worker job service time.",
                    "Increase Message Queue capacity if bursty async spikes occur.",
                ],
                limitations=limitation_note,
            )
        )

    return findings
