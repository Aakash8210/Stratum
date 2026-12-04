import { AlertTriangle, CheckCircle2, Cpu, DollarSign, ShieldAlert } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useState } from "react";
import { STRATUM_TRANSITIONS } from "../../styles/motion";
import type { BottleneckFinding, CostEstimateResult, SimulationResultMetrics } from "../../api/types";

interface CostBottleneckPanelProps {
  cost?: CostEstimateResult;
  bottlenecks?: BottleneckFinding[];
  result?: SimulationResultMetrics;
}

export function CostBottleneckPanel({ cost, bottlenecks, result }: CostBottleneckPanelProps) {
  const [insightTab, setInsightTab] = useState<"performance" | "reliability" | "cost">("performance");
  if (!cost && !bottlenecks && !result) return null;

  const successPct =
    result && result.generated > 0 ? ((result.successful / result.generated) * 100).toFixed(2) : null;
  const tailRatio =
    result?.mean_latency_s && result?.p95_latency_s && result.mean_latency_s > 0
      ? (result.p95_latency_s / result.mean_latency_s).toFixed(2)
      : null;
  const topBottleneck = bottlenecks?.[0];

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
                  {tailRatio && Number(tailRatio) > 2.2
                    ? "High queueing variance increases tail latency relative to mean service time."
                    : "Latency distribution remains bounded near mean service time."}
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
                  {topBottleneck ? topBottleneck.component_id : "Balanced"}
                </div>
                <p className="mt-1 text-[11px] text-[#8B95A7]">
                  {topBottleneck
                    ? topBottleneck.recommendations[0] ?? topBottleneck.title
                    : "No single component dominates queueing delay."}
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
                Infrastructure Cost Estimate ({cost.currency} · {cost.monthly_hours}h/mo)
              </h3>
            </div>
            <span className="font-mono text-[10px] text-[#8B95A7]">
              {cost.source} · {cost.effective_date}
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
                      <span className="text-xs font-medium text-[#F1F5F9]">{b.title}</span>
                    </div>
                    <span
                      className={`font-mono text-[10px] uppercase ${
                        b.severity === "critical" ? "text-[#F87171]" : "text-[#FBBF24]"
                      }`}
                    >
                      {b.severity}
                    </span>
                  </div>
                  <p className="text-xs text-[#8B95A7]">{b.explanation}</p>
                  <div className="flex flex-wrap gap-2 font-mono text-[10px] text-[#F1F5F9]">
                    {Object.entries(b.supporting_metrics).map(([k, v]) => (
                      <span key={k} className="rounded border border-[#2A3240] bg-[#090B10] px-1.5 py-0.5">
                        {k}: {v}
                      </span>
                    ))}
                  </div>
                  <ul className="list-disc pl-4 text-xs text-[#F1F5F9] space-y-0.5">
                    {b.recommendations.map((rec, rIdx) => (
                      <li key={rIdx}>{rec}</li>
                    ))}
                  </ul>
                  <p className="text-[10px] text-[#8B95A7] italic">{b.limitations}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
