import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { InfoPopover } from "../../components/InfoPopover";
import { ANALYTICS_HELP } from "../help/helpRegistry";
import type { SimulationResultMetrics } from "../../api/types";

interface AnalyticsChartsProps {
  result: SimulationResultMetrics;
}

export function AnalyticsCharts({ result }: AnalyticsChartsProps) {
  const series = (result.time_series ?? []).map((b) => ({
    time: `${b.bucket_start_s}s`,
    arrivals: b.arrivals,
    completions: b.completions,
    failures: b.rejections + b.timeouts,
    meanLatencyMs: b.mean_latency_s !== null ? Number((b.mean_latency_s * 1000).toFixed(2)) : null,
  }));

  const hist = (result.latency_histogram ?? []).map((h) => ({
    range: `${(h.lower_s * 1000).toFixed(0)}–${(h.upper_s * 1000).toFixed(0)}ms`,
    count: h.count,
  }));

  const rep = result.replication_summary;
  const overloaded = result.rejected > 0 || result.failed > 0 || result.timed_out > 0;

  return (
    <div className="space-y-4">
      {overloaded && (
        <div className="rounded border border-[#FBBF24]/40 bg-[#FBBF24]/10 px-3 py-2 text-xs text-[#F1F5F9]">
          <strong className="text-[#FBBF24]">Simulation completed — Infrastructure overloaded:</strong>{" "}
          The simulation job succeeded, but the modeled topology experienced{" "}
          <span className="font-mono">{result.rejected}</span> rejections,{" "}
          <span className="font-mono">{result.failed}</span> failures, and{" "}
          <span className="font-mono">{result.timed_out}</span> timeouts.
        </div>
      )}
      {/* Top KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="rounded border border-[#2A3240] bg-[#141923] p-3">
          <div className="flex items-center justify-between gap-1 text-[11px] text-[#8B95A7]">
            <span>Throughput</span>
            <InfoPopover label="Throughput help" title={ANALYTICS_HELP.throughput.label}>
              <p>{ANALYTICS_HELP.throughput.summary}</p>
              <p className="text-[#8B95A7]">{ANALYTICS_HELP.throughput.details}</p>
            </InfoPopover>
          </div>
          <div className="mt-1 font-mono text-lg font-semibold text-[#F1F5F9] tabular-nums">
            {result.throughput_rps.toFixed(2)} <span className="text-xs text-[#8B95A7]">req/s</span>
          </div>
        </div>
        <div className="rounded border border-[#2A3240] bg-[#141923] p-3">
          <div className="flex items-center justify-between gap-1 text-[11px] text-[#8B95A7]">
            <span>Mean / P95 Latency</span>
            <InfoPopover label="Latency help" title={ANALYTICS_HELP.latency.label}>
              <p>{ANALYTICS_HELP.latency.summary}</p>
              <p className="text-[#8B95A7]">{ANALYTICS_HELP.latency.details}</p>
            </InfoPopover>
          </div>
          <div className="mt-1 font-mono text-lg font-semibold text-[#66E3C4] tabular-nums">
            {result.mean_latency_s !== null ? `${(result.mean_latency_s * 1000).toFixed(1)}` : "N/A"}
            <span className="text-xs text-[#8B95A7]">
              {" "}
              / {result.p95_latency_s !== null ? `${(result.p95_latency_s * 1000).toFixed(1)} ms` : "N/A"}
            </span>
          </div>
        </div>
        <div className="rounded border border-[#2A3240] bg-[#141923] p-3">
          <div className="flex items-center justify-between gap-1 text-[11px] text-[#8B95A7]">
            <span>Success / Generated</span>
            <InfoPopover label="Outcomes help" title={ANALYTICS_HELP.outcomes.label}>
              <p>{ANALYTICS_HELP.outcomes.summary}</p>
              <p className="text-[#8B95A7]">{ANALYTICS_HELP.outcomes.details}</p>
            </InfoPopover>
          </div>
          <div className="mt-1 font-mono text-lg font-semibold text-[#F1F5F9] tabular-nums">
            {result.successful} <span className="text-xs text-[#8B95A7]">/ {result.generated}</span>
          </div>
        </div>
        <div className="rounded border border-[#2A3240] bg-[#141923] p-3">
          <div className="flex items-center justify-between gap-1 text-[11px] text-[#8B95A7]">
            <span>Rejected / Timed Out / Unfinished</span>
            <InfoPopover label="Occupancy help" title={ANALYTICS_HELP.occupancy.label}>
              <p>{ANALYTICS_HELP.occupancy.summary}</p>
              <p className="text-[#8B95A7]">{ANALYTICS_HELP.occupancy.details}</p>
            </InfoPopover>
          </div>
          <div className="mt-1 font-mono text-sm font-semibold text-[#FBBF24] tabular-nums">
            {result.rejected} / {result.timed_out} / {result.unfinished}
          </div>
        </div>
      </div>

      {/* 95% Confidence Intervals from Independent Replications */}
      {rep && (
        <div className="rounded border border-[#2A3240] bg-[#141923] p-4 space-y-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <h3 className="text-xs font-medium text-[#F1F5F9]">
                Statistical Uncertainty (95% Confidence Intervals)
              </h3>
              <InfoPopover label="Replications help" title={ANALYTICS_HELP.replications.label}>
                <p>{ANALYTICS_HELP.replications.summary}</p>
                <p className="text-[#8B95A7]">{ANALYTICS_HELP.replications.details}</p>
              </InfoPopover>
            </div>
            <span className="font-mono text-[11px] text-[#8B95A7] tabular-nums">
              n = {rep.num_replications} independent replications
            </span>
          </div>
          <div className="grid sm:grid-cols-3 gap-3 font-mono text-xs tabular-nums">
            <div className="rounded border border-[#2A3240] bg-[#090B10] p-2.5">
              <div className="text-[#8B95A7] text-[11px]">Mean Latency (ms)</div>
              <div className="text-[#66E3C4] mt-0.5">
                {rep.mean_latency_s.mean !== null
                  ? `${(rep.mean_latency_s.mean * 1000).toFixed(2)} [${((rep.mean_latency_s.ci_lower ?? 0) * 1000).toFixed(2)}, ${((rep.mean_latency_s.ci_upper ?? 0) * 1000).toFixed(2)}]`
                  : "N/A"}
              </div>
            </div>
            <div className="rounded border border-[#2A3240] bg-[#090B10] p-2.5">
              <div className="text-[#8B95A7] text-[11px]">P95 Latency (ms)</div>
              <div className="text-[#818CF8] mt-0.5">
                {rep.p95_latency_s.mean !== null
                  ? `${(rep.p95_latency_s.mean * 1000).toFixed(2)} [${((rep.p95_latency_s.ci_lower ?? 0) * 1000).toFixed(2)}, ${((rep.p95_latency_s.ci_upper ?? 0) * 1000).toFixed(2)}]`
                  : "N/A"}
              </div>
            </div>
            <div className="rounded border border-[#2A3240] bg-[#090B10] p-2.5">
              <div className="text-[#8B95A7] text-[11px]">Throughput (req/s)</div>
              <div className="text-[#F1F5F9] mt-0.5">
                {rep.throughput_rps.mean !== null
                  ? `${rep.throughput_rps.mean.toFixed(2)} [${(rep.throughput_rps.ci_lower ?? 0).toFixed(2)}, ${(rep.throughput_rps.ci_upper ?? 0).toFixed(2)}]`
                  : "N/A"}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Time-Series & Histogram Charts */}
      {series.length > 0 && (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="rounded border border-[#2A3240] bg-[#141923] p-4">
            <h3 className="text-xs font-medium text-[#F1F5F9] mb-3">
              Arrivals, Completions &amp; Drops Over Time
            </h3>
            <div className="h-52">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={series}>
                  <CartesianGrid stroke="#2A3240" strokeDasharray="3 3" />
                  <XAxis dataKey="time" stroke="#8B95A7" fontSize={11} />
                  <YAxis stroke="#8B95A7" fontSize={11} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "#090B10",
                      borderColor: "#2A3240",
                      fontSize: "12px",
                      color: "#F1F5F9",
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="arrivals"
                    stroke="#818CF8"
                    fill="#818CF8"
                    fillOpacity={0.15}
                    isAnimationActive={false}
                    name="Arrivals"
                  />
                  <Area
                    type="monotone"
                    dataKey="completions"
                    stroke="#66E3C4"
                    fill="#66E3C4"
                    fillOpacity={0.2}
                    isAnimationActive={false}
                    name="Completions"
                  />
                  <Area
                    type="monotone"
                    dataKey="failures"
                    stroke="#F87171"
                    fill="#F87171"
                    fillOpacity={0.2}
                    isAnimationActive={false}
                    name="Rejected + Timed Out"
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="rounded border border-[#2A3240] bg-[#141923] p-4">
            <h3 className="text-xs font-medium text-[#F1F5F9] mb-3">
              Mean Latency Over Time (ms)
            </h3>
            <div className="h-52">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={series}>
                  <CartesianGrid stroke="#2A3240" strokeDasharray="3 3" />
                  <XAxis dataKey="time" stroke="#8B95A7" fontSize={11} />
                  <YAxis stroke="#8B95A7" fontSize={11} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "#090B10",
                      borderColor: "#2A3240",
                      fontSize: "12px",
                      color: "#F1F5F9",
                    }}
                  />
                  <Line
                    type="monotone"
                    dataKey="meanLatencyMs"
                    stroke="#66E3C4"
                    strokeWidth={2}
                    dot={false}
                    connectNulls
                    isAnimationActive={false}
                    name="Mean Latency (ms)"
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}

      {hist.length > 0 && (
        <div className="rounded border border-[#2A3240] bg-[#141923] p-4">
          <h3 className="text-xs font-medium text-[#F1F5F9] mb-3">
            Successful Request Latency Distribution
          </h3>
          <div className="h-44">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={hist}>
                <CartesianGrid stroke="#2A3240" strokeDasharray="3 3" />
                <XAxis dataKey="range" stroke="#8B95A7" fontSize={10} />
                <YAxis stroke="#8B95A7" fontSize={11} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: "#090B10",
                    borderColor: "#2A3240",
                    fontSize: "12px",
                    color: "#F1F5F9",
                  }}
                />
                <Bar dataKey="count" fill="#66E3C4" radius={[2, 2, 0, 0]} isAnimationActive={false} name="Requests" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* Component Reliability & Failure Breakdown */}
      {(Object.keys(result.failure_reasons ?? {}).length > 0 ||
        Object.values(result.component_uptime ?? {}).some((u) => u < 1.0)) && (
        <div className="rounded border border-[#F87171]/40 bg-[#141923] p-4 space-y-2">
          <h3 className="text-xs font-medium text-[#F87171]">
            Reliability &amp; Outage Impact
          </h3>
          <div className="grid sm:grid-cols-2 gap-3 font-mono text-xs tabular-nums">
            <div>
              <div className="text-[#8B95A7] text-[11px] mb-1">Component Uptime</div>
              {Object.entries(result.component_uptime ?? {}).map(([nid, up]) => (
                <div key={nid} className="flex justify-between text-[#F1F5F9]">
                  <span>{nid}</span>
                  <span className={up < 1 ? "text-[#F87171]" : "text-[#34D399]"}>
                    {(up * 100).toFixed(1)}%
                  </span>
                </div>
              ))}
            </div>
            <div>
              <div className="text-[#8B95A7] text-[11px] mb-1">Failure Reasons</div>
              {Object.entries(result.failure_reasons ?? {}).map(([reason, cnt]) => (
                <div key={reason} className="flex justify-between text-[#F1F5F9]">
                  <span>{reason}</span>
                  <span className="text-[#F87171]">{cnt}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Component Breakdown Table */}
      {result.components && (
        <div className="overflow-x-auto rounded border border-[#2A3240] bg-[#141923]">
          <table className="w-full text-left font-mono text-xs tabular-nums">
            <thead className="border-b border-[#2A3240] bg-[#090B10] text-[#8B95A7]">
              <tr>
                <th className="px-3 py-2 font-medium">Component</th>
                <th className="px-3 py-2 font-medium">Arrivals</th>
                <th className="px-3 py-2 font-medium">Completed</th>
                <th className="px-3 py-2 font-medium">Rejected</th>
                <th className="px-3 py-2 font-medium">Occupancy %</th>
                <th className="px-3 py-2 font-medium">Service %</th>
                <th className="px-3 py-2 font-medium">Mean Queue Wait</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#2A3240] text-[#F1F5F9]">
              {Object.values(result.components).map((c) => (
                <tr key={c.node_id}>
                  <td className="px-3 py-2">
                    {c.node_id} <span className="text-[#8B95A7]">({c.node_type})</span>
                  </td>
                  <td className="px-3 py-2">{c.arrivals}</td>
                  <td className="px-3 py-2">{c.completed}</td>
                  <td className="px-3 py-2">{c.rejected}</td>
                  <td className="px-3 py-2 text-[#66E3C4]">{(c.utilization * 100).toFixed(1)}%</td>
                  <td className="px-3 py-2">{(c.local_service_utilization * 100).toFixed(1)}%</td>
                  <td className="px-3 py-2">{(c.mean_queue_wait_s * 1000).toFixed(2)} ms</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
