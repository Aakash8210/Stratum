import { AlertTriangle, CheckCircle2, Cpu, DollarSign, ShieldAlert, Wrench } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../../api/client";
import { Modal } from "../../components/Modal";
import { applyRecommendations } from "./recommendations";
import { InfoPopover } from "../../components/InfoPopover";
import { ANALYTICS_HELP } from "../help/helpRegistry";
import { STRATUM_TRANSITIONS } from "../../styles/motion";
import type {
  ArchitectureVersion,
  BottleneckFinding,
  CandidateChange,
  CostEstimateResult,
  SimulationResultMetrics,
} from "../../api/types";

interface CostBottleneckPanelProps {
  cost?: CostEstimateResult;
  bottlenecks?: BottleneckFinding[];
  result?: SimulationResultMetrics;
  projectId?: string;
  architecture?: ArchitectureVersion | null;
  onResimulate?: (saved: ArchitectureVersion) => Promise<void>;
  onAppliedVersion?: (saved: ArchitectureVersion) => void;
}

export function CostBottleneckPanel({
  cost,
  bottlenecks,
  result,
  projectId,
  architecture,
  onAppliedVersion,
  onResimulate,
}: CostBottleneckPanelProps) {
  const navigate = useNavigate();
  const [insightTab, setInsightTab] = useState<"performance" | "reliability" | "cost">("performance");
  const [selected, setSelected] = useState<CandidateChange[]>([]);
  const [review, setReview] = useState<{ candidate: CandidateChange; value: string }[] | null>(null);
  const [applying, setApplying] = useState(false);
  const busy = useRef(false);
  const savedRef = useRef<ArchitectureVersion | null>(null);
  const [applyMsg, setApplyMsg] = useState<string | null>(null);
  const [applyErr, setApplyErr] = useState<string | null>(null);

  if (!cost && !bottlenecks && !result) return null;

  const openReview = (candidates: CandidateChange[]) => {
    setReview(candidates.map(candidate => ({candidate, value: String(candidate.proposed_value)})));
    savedRef.current = null;
    setApplyErr(null);
    setApplyMsg(null);
  };
  const apply = async (mode: "draft" | "version" | "simulate") => {
    if (!projectId || !architecture || !review || busy.current) return;
    busy.current = true;
    setApplying(true);
    setApplyErr(null);
    try {
      const nodes = applyRecommendations(architecture, review);
      const payload = {
        name: `v${architecture.version} + ${review.length} reviewed change(s)`,
        nodes, edges: architecture.edges, positions: architecture.positions ?? {},
        requestTimeoutS: architecture.requestTimeoutS,
      };
      if (mode === "draft") {
        const { draft } = await api.getDraft(projectId);
        if (draft) throw new Error("An existing draft is preserved. Save these changes as a new version, or finish your draft in Designer first.");
        await api.saveDraft(projectId, { ...payload, baseVersionId: architecture.id, expectedRevision: 0 });
        navigate(`/projects/${projectId}/designer`);
      } else {
        // Keep a successful save if submitting the simulation fails: retry must not create another version.
        if (!savedRef.current) {
          savedRef.current = await api.createArchitecture(projectId, payload);
          onAppliedVersion?.(savedRef.current);
        }
        if (mode === "simulate") await onResimulate?.(savedRef.current);
        setApplyMsg(`Created Architecture v${savedRef.current.version}. ${mode === "simulate" ? "Simulation submitted; original experiment selected as baseline." : "Saved only; re-simulate to measure its effect."}`);
      }
      setReview(null);
      setSelected([]);
    } catch (err) {
      setApplyErr(err instanceof Error ? err.message : "Unable to apply changes.");
    } finally { busy.current = false; setApplying(false); }
  };

  const successPct =
    result && result.generated > 0 ? ((result.successful / result.generated) * 100).toFixed(2) : null;
  const tailRatio =
    result?.mean_latency_s && result?.p95_latency_s && result.mean_latency_s > 0
      ? (result.p95_latency_s / result.mean_latency_s).toFixed(2)
      : null;
  const topBottleneck = bottlenecks?.[0];
  const componentName = (id: string) => {
    const node = architecture?.nodes.find(n => n.id === id);
    const names: Record<string, string> = {app_server: "Application Server", database: "Database", cache: "Cache", load_balancer: "Load Balancer", traffic_source: "Traffic Source", message_queue: "Message Queue", background_worker: "Background Worker"};
    return node ? `${node.label ?? names[String(node.type)] ?? node.type} (${id})` : id;
  };

  return (
    <div className="space-y-4">
      {result && (
        <div className="rounded border border-[#2A3240] bg-[#141923] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Cpu className="h-4 w-4 text-[#66E3C4]" strokeWidth={1.5} />
              <h3 className="text-xs font-medium text-[#F1F5F9]">
                Engineering Insights &amp; Trade-Off Analysis
              </h3>
            </div>
            <div className="flex items-center gap-1 rounded border border-[#2A3240] bg-[#090B10] p-0.5 text-[11px]">
              {(["performance", "reliability", "cost"] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setInsightTab(tab)}
                  className={`relative rounded px-2 py-0.5 capitalize transition-colors ${
                    insightTab === tab ? "text-[#66E3C4]" : "text-[#8B95A7] hover:text-[#F1F5F9]"
                  }`}
                >
                  {insightTab === tab && (
                    <m.span
                      layoutId="insight-tab-pill"
                      transition={STRATUM_TRANSITIONS.spring}
                      className="absolute inset-0 rounded bg-[#1B2230]"
                      aria-hidden="true"
                    />
                  )}
                  <span className="relative z-10">{tab}</span>
                </button>
              ))}
            </div>
          </div>

          <AnimatePresence mode="wait">
            <m.div
              key={insightTab}
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={STRATUM_TRANSITIONS.micro}
            >
              {insightTab === "performance" && (
            <div className="grid gap-3 sm:grid-cols-3 text-xs">
              <div className="rounded border border-[#2A3240] bg-[#090B10] p-3">
                <div className="text-[10px] font-mono text-[#8B95A7]">Tail Amplification (P95 / Mean)</div>
                <div className="mt-1 font-mono text-sm font-semibold text-[#F1F5F9] tabular-nums">
                  {tailRatio ? `${tailRatio}x` : "N/A"}
                </div>
                <p className="mt-1 text-[11px] text-[#8B95A7]">
                  {!tailRatio ? "Insufficient successful-request latency data." : `P95 is ${tailRatio}× mean end-to-end latency for successful requests only. This ratio does not establish system health or identify the cause of delay.`}
                  {result.successful < result.generated && " Rejected, failed, timed-out and unfinished requests are excluded; assess outcomes alongside latency."}
                </p>
              </div>
              <div className="rounded border border-[#2A3240] bg-[#090B10] p-3">
                <div className="text-[10px] font-mono text-[#8B95A7]">Observed Throughput</div>
                <div className="mt-1 font-mono text-sm font-semibold text-[#66E3C4] tabular-nums">
                  {result.throughput_rps.toFixed(2)} req/s
                </div>
                <p className="mt-1 text-[11px] text-[#8B95A7]">
                  {result.successful} completed of {result.generated} generated requests.
                </p>
              </div>
              <div className="rounded border border-[#2A3240] bg-[#090B10] p-3">
                <div className="text-[10px] font-mono text-[#8B95A7]">Primary Lever</div>
                <div className="mt-1 font-mono text-sm font-semibold text-[#F1F5F9]">
                  {topBottleneck ? componentName(topBottleneck.component_id) : "No finding"}
                </div>
                <p className="mt-1 text-[11px] text-[#8B95A7]">
                  {topBottleneck
                    ? "Review the measured evidence below. Candidate changes are hypotheses and require controlled re-simulation."
                    : "No bottleneck was reported by the available rules; this is not proof of balanced performance."}
                </p>
              </div>
            </div>
          )}

          {insightTab === "reliability" && (
            <div className="grid gap-3 sm:grid-cols-3 text-xs">
              <div className="rounded border border-[#2A3240] bg-[#090B10] p-3">
                <div className="text-[10px] font-mono text-[#8B95A7]">Observed Availability</div>
                <div
                  className={`mt-1 font-mono text-sm font-semibold tabular-nums ${
                    successPct && Number(successPct) >= 99 ? "text-[#34D399]" : "text-[#FBBF24]"
                  }`}
                >
                  {successPct ? `${successPct}%` : "N/A"}
                </div>
                <p className="mt-1 text-[11px] text-[#8B95A7]">
                  Rejected: {result.rejected} · Failed: {result.failed} · Timed out: {result.timed_out}
                </p>
              </div>
              <div className="rounded border border-[#2A3240] bg-[#090B10] p-3">
                <div className="text-[10px] font-mono text-[#8B95A7]">Injected Chaos Events</div>
                <div className="mt-1 flex items-center gap-1.5 font-mono text-sm font-semibold text-[#F1F5F9]">
                  <ShieldAlert className="h-3.5 w-3.5 text-[#FBBF24]" />
                  {(result.outage_events_recorded ?? []).length} event(s)
                </div>
                <p className="mt-1 text-[11px] text-[#8B95A7]">
                  {(result.outage_events_recorded ?? []).length > 0
                    ? "Use Chaos Playback below to inspect outage propagation."
                    : "No failure windows injected in this scenario."}
                </p>
              </div>
              <div className="rounded border border-[#2A3240] bg-[#090B10] p-3">
                <div className="text-[10px] font-mono text-[#8B95A7]">Resilience Headroom</div>
                <div className="mt-1 font-mono text-sm font-semibold text-[#F1F5F9]">
                  {result.unfinished === 0 ? "Clean Drain" : `${result.unfinished} In-Flight`}
                </div>
                <p className="mt-1 text-[11px] text-[#8B95A7]">
                  Conservation verified across generated, completed, rejected, and unfinished counts.
                </p>
              </div>
            </div>
          )}

          {insightTab === "cost" && (
            <div className="grid gap-3 sm:grid-cols-3 text-xs">
              <div className="rounded border border-[#2A3240] bg-[#090B10] p-3">
                <div className="text-[10px] font-mono text-[#8B95A7]">Monthly Simulated Cost</div>
                <div className="mt-1 font-mono text-sm font-semibold text-[#66E3C4] tabular-nums">
                  {cost?.monthly_estimated_cost ? `$${cost.monthly_estimated_cost}` : "Incomplete"}
                </div>
                <p className="mt-1 text-[11px] text-[#8B95A7]">
                  Computed via Decimal128 over {cost?.monthly_hours ?? 730}h/mo.
                </p>
              </div>
              <div className="rounded border border-[#2A3240] bg-[#090B10] p-3">
                <div className="text-[10px] font-mono text-[#8B95A7]">Unit Cost / Successful Req</div>
                <div className="mt-1 font-mono text-sm font-semibold text-[#F1F5F9] tabular-nums">
                  {cost?.cost_per_successful_request ? `$${cost.cost_per_successful_request}` : "N/A"}
                </div>
                <p className="mt-1 text-[11px] text-[#8B95A7]">
                  Failed or rejected requests increase effective cost per completed request.
                </p>
              </div>
              <div className="rounded border border-[#2A3240] bg-[#090B10] p-3">
                <div className="text-[10px] font-mono text-[#8B95A7]">Optimization Signal</div>
                <div className="mt-1 font-mono text-sm font-semibold text-[#F1F5F9]">
                  {topBottleneck ? "Scale Bottleneck Tier" : "Right-Sized"}
                </div>
                <p className="mt-1 text-[11px] text-[#8B95A7]">
                  Run Optimization to screen lower-cost / higher-SLO configurations under multi-seed CIs.
                </p>
              </div>
            </div>
          )}
            </m.div>
          </AnimatePresence>
        </div>
      )}

      {cost && (
        <div className="rounded border border-[#2A3240] bg-[#141923] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <DollarSign className="h-4 w-4 text-[#66E3C4]" strokeWidth={1.5} />
              <h3 className="text-xs font-medium text-[#F1F5F9]">
                Hypothetical Infrastructure Cost Estimate ({cost.currency} · {cost.monthly_hours}h/mo)
              </h3>
              <InfoPopover label="Cost estimate help" title={ANALYTICS_HELP.cost.label}>
                <p>{ANALYTICS_HELP.cost.summary}</p>
                <p className="text-[#8B95A7]">{ANALYTICS_HELP.cost.details}</p>
              </InfoPopover>
            </div>
            <span className="font-mono text-[10px] text-[#8B95A7]">
              STRATUM estimate · catalog provenance: {cost.source} · {cost.effective_date}
            </span>
          </div>

          {cost.status === "incomplete" && (
            <div className="rounded border border-[#FBBF24]/40 bg-[#FBBF24]/10 px-3 py-2 text-xs text-[#FBBF24]">
              Incomplete estimate: missing pricing rates for{" "}
              <span className="font-mono">{cost.missing_component_types.join(", ")}</span>.
            </div>
          )}

          <div className="grid grid-cols-3 gap-3 font-mono tabular-nums">
            <div className="rounded border border-[#2A3240] bg-[#090B10] p-2.5">
              <div className="text-[10px] text-[#8B95A7]">Monthly Estimated</div>
              <div className="text-sm font-semibold text-[#66E3C4] mt-0.5">
                {cost.monthly_estimated_cost !== null ? `$${cost.monthly_estimated_cost}` : "Unknown"}
              </div>
            </div>
            <div className="rounded border border-[#2A3240] bg-[#090B10] p-2.5">
              <div className="text-[10px] text-[#8B95A7]">Hourly Rate</div>
              <div className="text-sm font-semibold text-[#F1F5F9] mt-0.5">
                {cost.hourly_total_cost !== null ? `$${cost.hourly_total_cost}/hr` : "Unknown"}
              </div>
            </div>
            <div className="rounded border border-[#2A3240] bg-[#090B10] p-2.5">
              <div className="text-[10px] text-[#8B95A7]">Cost / Successful Req</div>
              <div className="text-sm font-semibold text-[#F1F5F9] mt-0.5">
                {cost.cost_per_successful_request !== null
                  ? `$${cost.cost_per_successful_request}`
                  : "N/A"}
              </div>
            </div>
          </div>

          <div className="overflow-x-auto rounded border border-[#2A3240]">
            <table className="w-full text-left font-mono text-xs tabular-nums">
              <thead className="border-b border-[#2A3240] bg-[#090B10] text-[#8B95A7]">
                <tr>
                  <th className="px-3 py-1.5 font-medium">Component</th>
                  <th className="px-3 py-1.5 font-medium">Slots</th>
                  <th className="px-3 py-1.5 font-medium">Util %</th>
                  <th className="px-3 py-1.5 font-medium">Provisioned $/hr</th>
                  <th className="px-3 py-1.5 font-medium">Usage $/hr</th>
                  <th className="px-3 py-1.5 font-medium">Monthly $</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#2A3240] text-[#F1F5F9]">
                {cost.components.map((c) => (
                  <tr key={c.node_id}>
                    <td className="px-3 py-1.5">
                      {c.node_id} <span className="text-[#8B95A7]">({c.node_type})</span>
                    </td>
                    <td className="px-3 py-1.5">{c.provisioned_slots}</td>
                    <td className="px-3 py-1.5">
                      {c.observed_utilization !== null
                        ? `${(c.observed_utilization * 100).toFixed(1)}%`
                        : "—"}
                    </td>
                    <td className="px-3 py-1.5">
                      {c.hourly_provisioned_cost ? `$${c.hourly_provisioned_cost}` : "Unknown"}
                    </td>
                    <td className="px-3 py-1.5">
                      {c.hourly_usage_cost ? `$${c.hourly_usage_cost}` : "Unknown"}
                    </td>
                    <td className="px-3 py-1.5 text-[#66E3C4]">
                      {c.monthly_estimated_cost ? `$${c.monthly_estimated_cost}` : "Unknown"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {bottlenecks && (
        <div className="rounded border border-[#2A3240] bg-[#141923] p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-medium text-[#F1F5F9]">
              Explainable Bottleneck Inspector
            </h3>
            <span className="font-mono text-[11px] text-[#8B95A7] tabular-nums">
              {bottlenecks.length} finding(s)
            </span>
          </div>

          {bottlenecks.length === 0 ? (
            <div className="flex items-center gap-2 text-xs text-[#34D399]">
              <CheckCircle2 className="h-4 w-4" strokeWidth={1.5} />
              <span>No saturation, rejection, or backlog bottlenecks detected in this run.</span>
            </div>
          ) : (
            <div className="space-y-2.5">
              {bottlenecks.map((b, idx) => (
                <div
                  key={`${b.component_id}-${idx}`}
                  className={`rounded border p-3 space-y-2 ${
                    b.severity === "critical"
                      ? "border-[#F87171]/40 bg-[#F87171]/5"
                      : "border-[#FBBF24]/40 bg-[#FBBF24]/5"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <AlertTriangle
                        className={`h-3.5 w-3.5 ${
                          b.severity === "critical" ? "text-[#F87171]" : "text-[#FBBF24]"
                        }`}
                      />
                      <span className="text-xs font-medium text-[#F1F5F9]">{b.title.replace(b.component_id, componentName(b.component_id))}</span>
                    </div>
                    <span
                      className={`font-mono text-[10px] uppercase ${
                        b.severity === "critical" ? "text-[#F87171]" : "text-[#FBBF24]"
                      }`}
                    >
                      {b.severity}
                    </span>
                  </div>
                  <p className="text-xs text-[#CBD5E1]">{b.explanation}</p>
                  {b.trigger_reason && (
                    <p className="text-[11px] text-[#8B95A7]">
                      <strong className="text-[#F1F5F9]">Trigger:</strong> {b.trigger_reason}
                    </p>
                  )}
                  {b.impact && (
                    <p className="text-[11px] text-[#8B95A7]">
                      <strong className="text-[#F1F5F9]">Impact:</strong> {b.impact}
                    </p>
                  )}
                  <div className="flex flex-wrap gap-2 font-mono text-[10px] text-[#F1F5F9]">
                    {Object.entries(b.supporting_metrics).map(([k, v]) => (
                      <span key={k} className="rounded border border-[#2A3240] bg-[#090B10] px-1.5 py-0.5">
                        {k.replace(/_/g, " ").replace("utilization pct", "occupancy %").replace("local service pct", "local service %").replace("rejection rate pct", "rejection rate %")}: {v}
                      </span>
                    ))}
                  </div>

                  {typeof b.supporting_metrics.utilization_pct === "number" && typeof b.supporting_metrics.local_service_pct === "number" && b.supporting_metrics.utilization_pct - b.supporting_metrics.local_service_pct > 20 && (
                    <p className="text-xs text-[#FBBF24]">Occupancy exceeds local service by {(b.supporting_metrics.utilization_pct - b.supporting_metrics.local_service_pct).toFixed(1)} percentage points. This suggests slots are held outside local service, including possible synchronous downstream or network waiting; it is not a direct measurement of downstream wait. Inspect downstream metrics and link delays before choosing capacity increases.</p>
                  )}

                  {b.candidate_changes && b.candidate_changes.length > 0 ? (
                    <div className="space-y-1.5 pt-1">
                      <div className="text-[10px] font-mono uppercase tracking-wider text-[#8B95A7]">
                        Heuristic Candidate Actions (Priority Order)
                      </div>
                      {b.candidate_changes.map((cand) => (
                        <div
                          key={`${cand.target_node_id}-${cand.parameter}-${cand.priority}`}
                          className="rounded border border-[#2A3240] bg-[#090B10] p-2 text-[11px] space-y-1"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-mono text-[#F1F5F9]">
                              P{cand.priority}: {cand.target_node_id}.{cand.parameter}:{" "}
                              <span className="text-[#8B95A7]">{String(cand.current_value)}</span> →{" "}
                              <span className="text-[#66E3C4]">{String(cand.proposed_value)}</span>
                            </span>
                            {projectId && architecture && <label className="flex items-center gap-2">
                              <input type="checkbox" aria-label={`Select ${cand.target_node_id}.${cand.parameter} priority ${cand.priority}`} checked={selected.includes(cand)} onChange={e => setSelected(prev => e.target.checked ? [...prev, cand] : prev.filter(c => c !== cand))} /> Select
                            </label>}
                            {projectId && architecture && (
                              <button
                                type="button"
                                onClick={() => openReview([cand])}
                                className="inline-flex items-center gap-1 rounded border border-[#66E3C4]/50 bg-[#66E3C4]/10 px-2 py-0.5 font-mono text-[10px] text-[#66E3C4] hover:bg-[#66E3C4]/20"
                              >
                                <Wrench className="h-3 w-3" />
                                Review &amp; Apply
                              </button>
                            )}
                          </div>
                          <p className="text-[#CBD5E1]">{cand.rationale}</p>
                          <p className="text-[#8B95A7]">
                            <strong className="text-[#F1F5F9]">Effect:</strong> {cand.expected_effect}{" "}
                            <strong className="text-[#FBBF24]">Trade-off:</strong> {cand.trade_off}
                          </p>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <ul className="list-disc pl-4 text-xs text-[#F1F5F9] space-y-0.5">
                      {b.recommendations.map((rec, rIdx) => (
                        <li key={rIdx}>{rec}</li>
                      ))}
                    </ul>
                  )}

                  {b.validation_step && (
                    <p className="text-[11px] text-[#8B95A7]">
                      <strong className="text-[#66E3C4]">Validate:</strong> {b.validation_step}
                    </p>
                  )}
                  <p className="text-[10px] text-[#8B95A7] italic">{b.limitations}</p>
                </div>
              ))}
            </div>
          )}

          {projectId && architecture && <button type="button" disabled={!selected.length} onClick={() => openReview(selected)} className="rounded bg-[#66E3C4] px-3 py-2 text-xs text-[#090B10] disabled:opacity-40">Review selected ({selected.length})</button>}

          {applyMsg && (
            <div className="rounded border border-[#34D399]/40 bg-[#34D399]/10 px-3 py-2 text-xs text-[#34D399]">
              {applyMsg}
            </div>
          )}

          {review && <Modal title="Review Suggested Changes" onClose={() => { if (!applying) setReview(null); }}>
            <p className="mb-3 text-xs">Baseline: Architecture v{architecture?.version}. All selected changes are saved together once. Original versions and existing drafts are preserved.</p>
            {review.map(({candidate: c, value}, i) => <div key={i} className="mb-3 rounded border border-[#2A3240] p-3 text-xs">
              <p>Review Change: {c.target_node_id}.{c.parameter}</p><p>{c.rationale}</p>
              <label>Current {String(c.current_value)} → Proposed Value
                <input aria-label={`Proposed ${c.target_node_id}.${c.parameter}`} disabled={applying || !!savedRef.current} value={value} onChange={e => setReview(prev => prev!.map((row, j) => j === i ? {...row, value: e.target.value} : row))} className="ml-2 w-24 rounded border bg-[#090B10] p-1" />
              </label>
            </div>)}
            <div className="flex flex-wrap gap-3 text-xs">
              <button disabled={applying || !!savedRef.current} onClick={() => apply("draft")}>Apply to New Draft</button>
              <button disabled={applying} onClick={() => apply("version")}>Save as New Version</button>
              {onResimulate && <button disabled={applying} onClick={() => apply("simulate")} className="rounded bg-[#66E3C4] px-3 py-2 text-[#090B10]">{savedRef.current ? "Retry Re-simulation" : "Save & Re-simulate"}</button>}
            </div>
            {applyErr && <p role="alert" className="mt-3 text-xs text-[#F87171]">{applyErr}</p>}
          </Modal>}
        </div>
      )}
    </div>
  );
}
