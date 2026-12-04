import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, Download, FileText, GitCompare, Printer } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api } from "../../api/client";
import { WorkspaceSkeleton } from "../../components/ObsidianSkeleton";
import type { Experiment, ExperimentComparison, Project, SimulationReport } from "../../api/types";

function fmtNum(val: number | null | undefined, digits = 3, suffix = ""): string {
  if (val === null || val === undefined || Number.isNaN(val)) return "—";
  return `${val.toFixed(digits)}${suffix}`;
}

export function ReportsPage() {
  const { projectId = "" } = useParams();
  const [project, setProject] = useState<Project | null>(null);
  const [experiments, setExperiments] = useState<Experiment[]>([]);
  const [comparisons, setComparisons] = useState<ExperimentComparison[]>([]);
  const [reports, setReports] = useState<SimulationReport[]>([]);
  const [baselineId, setBaselineId] = useState("");
  const [candidateId, setCandidateId] = useState("");
  const [reportExpId, setReportExpId] = useState("");
  const [reportTitle, setReportTitle] = useState("");
  const [activeComparison, setActiveComparison] = useState<ExperimentComparison | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    if (!projectId) return;
    setLoading(true);
    setError(null);
    try {
      const [proj, expResp, cmpResp, repResp] = await Promise.all([
        api.getProject(projectId),
        api.listExperiments(projectId),
        api.listComparisons(projectId),
        api.listReports(projectId),
      ]);
      setProject(proj);
      const completed = expResp.items.filter((e) => e.status === "succeeded");
      setExperiments(completed);
      setComparisons(cmpResp.items);
      setReports(repResp.items);
      if (completed.length > 0) {
        setBaselineId((prev) => prev || completed[completed.length - 1].id);
        setCandidateId((prev) => prev || completed[0].id);
        setReportExpId((prev) => prev || completed[0].id);
      }
      if (cmpResp.items.length > 0) {
        setActiveComparison((prev) => prev || cmpResp.items[0]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load comparisons & reports.");
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleCompare = async () => {
    if (!baselineId || !candidateId) return;
    setBusy(true);
    setError(null);
    try {
      const created = await api.createComparison(projectId, {
        baselineExperimentId: baselineId,
        candidateExperimentId: candidateId,
      });
      setActiveComparison(created);
      setComparisons((prev) => [created, ...prev]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Comparison failed.");
    } finally {
      setBusy(false);
    }
  };

  const handleGenerateReport = async () => {
    if (!reportExpId) return;
    setBusy(true);
    setError(null);
    try {
      const created = await api.createReport(projectId, {
        experimentId: reportExpId,
        title: reportTitle.trim() || undefined,
        comparisonId: activeComparison?.id,
      });
      setReports((prev) => [created, ...prev]);
      setReportTitle("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Report generation failed.");
    } finally {
      setBusy(false);
    }
  };

  const chartData = activeComparison
    ? [
        {
          metric: "Mean Lat (ms)",
          Baseline: (activeComparison.metrics.mean_latency_s.baseline ?? 0) * 1000,
          Candidate: (activeComparison.metrics.mean_latency_s.candidate ?? 0) * 1000,
        },
        {
          metric: "P95 Lat (ms)",
          Baseline: (activeComparison.metrics.p95_latency_s.baseline ?? 0) * 1000,
          Candidate: (activeComparison.metrics.p95_latency_s.candidate ?? 0) * 1000,
        },
        {
          metric: "Throughput (req/s)",
          Baseline: activeComparison.metrics.throughput_rps.baseline ?? 0,
          Candidate: activeComparison.metrics.throughput_rps.candidate ?? 0,
        },
        {
          metric: "Monthly Cost ($)",
          Baseline: activeComparison.metrics.monthly_cost_usd.baseline ?? 0,
          Candidate: activeComparison.metrics.monthly_cost_usd.candidate ?? 0,
        },
      ]
    : [];

  if (loading) {
    return <WorkspaceSkeleton label="Loading reports and comparisons..." />;
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 text-zinc-100">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#2A3240] pb-4">
        <div>
          <Link
            to={`/projects/${projectId}`}
            className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-zinc-200"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back to {project?.name ?? "Project"}
          </Link>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">
            Comparisons &amp; Engineering Reports
          </h1>
          <p className="text-xs font-mono text-zinc-400">
            Side-by-side deltas, observation-window checks, and reproducible JSON / CSV / Printable HTML exports
          </p>
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded border border-red-900/60 bg-red-950/50 p-3 text-sm text-red-200">
          {error}
        </div>
      )}

      {/* Side-by-Side Comparison Section */}
      <section className="rounded-lg border border-[#2A3240] bg-[#141923] p-5 space-y-4">
        <div className="flex items-center gap-2">
          <GitCompare className="h-4 w-4 text-[#66E3C4]" />
          <h2 className="text-sm font-semibold text-zinc-100">
            Side-by-Side Experiment Comparison
          </h2>
        </div>

        {loading ? (
          <p className="text-xs text-zinc-400">Loading completed experiments...</p>
        ) : experiments.length === 0 ? (
          <p className="text-xs text-zinc-400">
            Run at least one simulation experiment to compare runs and generate reports.
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <label className="block space-y-1 text-xs">
              <span className="text-zinc-400">Baseline Experiment</span>
              <select
                value={baselineId}
                onChange={(e) => setBaselineId(e.target.value)}
                className="w-full rounded border border-[#2A3240] bg-[#090B10] px-2.5 py-2 font-mono text-xs text-zinc-100"
              >
                {experiments.map((exp) => (
                  <option key={exp.id} value={exp.id}>
                    {exp.id.slice(0, 8)} · seed {exp.seed} · {exp.createdAt.slice(0, 19)}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1 text-xs">
              <span className="text-zinc-400">Candidate Experiment</span>
              <select
                value={candidateId}
                onChange={(e) => setCandidateId(e.target.value)}
                className="w-full rounded border border-[#2A3240] bg-[#090B10] px-2.5 py-2 font-mono text-xs text-zinc-100"
              >
                {experiments.map((exp) => (
                  <option key={exp.id} value={exp.id}>
                    {exp.id.slice(0, 8)} · seed {exp.seed} · {exp.createdAt.slice(0, 19)}
                  </option>
                ))}
              </select>
            </label>

            <div className="flex items-end">
              <button
                type="button"
                disabled={busy || !baselineId || !candidateId}
                onClick={handleCompare}
                className="w-full rounded bg-[#66E3C4] px-4 py-2 text-xs font-semibold text-[#090B10] hover:bg-[#52d1b2] disabled:opacity-50"
              >
                {busy ? "Comparing..." : "Run Comparison"}
              </button>
            </div>
          </div>
        )}

        {activeComparison && (
          <div className="space-y-4 pt-2">
            {activeComparison.warnings.length > 0 && (
              <div className="rounded border border-amber-500/40 bg-amber-950/30 p-3 text-xs text-amber-200 space-y-1">
                <div className="font-semibold">Comparison Warnings</div>
                <ul className="list-disc pl-4 space-y-0.5">
                  {activeComparison.warnings.map((w, idx) => (
                    <li key={idx}>{w}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <div className="overflow-x-auto rounded border border-[#2A3240] bg-[#090B10]">
                <table className="w-full text-left text-xs tabular-nums">
                  <thead className="border-b border-[#2A3240] bg-[#1B2230] text-zinc-300">
                    <tr>
                      <th className="px-3 py-2">Metric</th>
                      <th className="px-3 py-2">Baseline</th>
                      <th className="px-3 py-2">Candidate</th>
                      <th className="px-3 py-2">Delta</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#2A3240]">
                    {[
                      ["Mean Latency (s)", activeComparison.metrics.mean_latency_s, 4],
                      ["P95 Latency (s)", activeComparison.metrics.p95_latency_s, 4],
                      ["Throughput (req/s)", activeComparison.metrics.throughput_rps, 2],
                      ["Success Rate", activeComparison.metrics.success_rate, 4],
                      ["Monthly Cost ($)", activeComparison.metrics.monthly_cost_usd, 2],
                      ["Bottlenecks", activeComparison.metrics.bottleneck_count, 0],
                    ].map(([label, d, digits]) => {
                      const delta = d as ExperimentComparison["metrics"]["mean_latency_s"];
                      const dec = digits as number;
                      return (
                        <tr key={label as string}>
                          <td className="px-3 py-2 font-medium text-zinc-200">{label as string}</td>
                          <td className="px-3 py-2 font-mono text-zinc-300">{fmtNum(delta.baseline, dec)}</td>
                          <td className="px-3 py-2 font-mono text-zinc-100">{fmtNum(delta.candidate, dec)}</td>
                          <td className="px-3 py-2 font-mono text-[#66E3C4]">
                            {delta.absolute !== null
                              ? `${delta.absolute >= 0 ? "+" : ""}${delta.absolute.toFixed(dec)}`
                              : "—"}
                            {delta.relative_pct !== null
                              ? ` (${delta.relative_pct >= 0 ? "+" : ""}${delta.relative_pct.toFixed(1)}%)`
                              : ""}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="h-60 rounded border border-[#2A3240] bg-[#090B10] p-3">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#2A3240" />
                    <XAxis dataKey="metric" stroke="#9CA3AF" tick={{ fontSize: 11 }} />
                    <YAxis stroke="#9CA3AF" tick={{ fontSize: 11 }} />
                    <Tooltip
                      contentStyle={{ backgroundColor: "#141923", borderColor: "#2A3240", fontSize: 12 }}
                    />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar dataKey="Baseline" fill="#818CF8" isAnimationActive={false} />
                    <Bar dataKey="Candidate" fill="#66E3C4" isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Reproducible Reports & Exports */}
      <section className="rounded-lg border border-[#2A3240] bg-[#141923] p-5 space-y-4">
        <div className="flex items-center gap-2">
          <FileText className="h-4 w-4 text-[#818CF8]" />
          <h2 className="text-sm font-semibold text-zinc-100">
            Reproducible Reports &amp; Exports
          </h2>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <label className="block space-y-1 text-xs">
            <span className="text-zinc-400">Source Experiment</span>
            <select
              value={reportExpId}
              onChange={(e) => setReportExpId(e.target.value)}
              className="w-full rounded border border-[#2A3240] bg-[#090B10] px-2.5 py-2 font-mono text-xs text-zinc-100"
            >
              {experiments.map((exp) => (
                <option key={exp.id} value={exp.id}>
                  {exp.id.slice(0, 8)} · seed {exp.seed}
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1 text-xs">
            <span className="text-zinc-400">Report Title (optional)</span>
            <input
              type="text"
              value={reportTitle}
              onChange={(e) => setReportTitle(e.target.value)}
              placeholder="e.g., Baseline vs Scaled Capacity"
              className="w-full rounded border border-[#2A3240] bg-[#090B10] px-2.5 py-2 text-xs text-zinc-100 placeholder:text-zinc-600"
            />
          </label>

          <div className="flex items-end">
            <button
              type="button"
              disabled={busy || !reportExpId}
              onClick={handleGenerateReport}
              className="w-full rounded border border-[#818CF8]/60 bg-[#818CF8]/15 px-4 py-2 text-xs font-semibold text-[#818CF8] hover:bg-[#818CF8]/25 disabled:opacity-50"
            >
              Generate Report Snapshot
            </button>
          </div>
        </div>

        {reports.length === 0 ? (
          <p className="text-xs text-zinc-400">No reports generated yet for this project.</p>
        ) : (
          <div className="divide-y divide-[#2A3240] rounded border border-[#2A3240] bg-[#090B10]">
            {reports.map((rep) => (
              <div
                key={rep.id}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
              >
                <div>
                  <div className="font-medium text-zinc-100">{rep.title}</div>
                  <div className="font-mono text-zinc-400">
                    Report {rep.id.slice(0, 8)} · Exp {rep.experimentId.slice(0, 8)} · {rep.createdAt}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href={api.getReportExportUrl(projectId, rep.id, "json")}
                    download
                    className="inline-flex items-center gap-1 rounded border border-[#2A3240] bg-[#1B2230] px-2.5 py-1.5 font-mono text-zinc-200 hover:bg-[#2A3240]"
                  >
                    <Download className="h-3 w-3" /> Export JSON
                  </a>
                  <a
                    href={api.getReportExportUrl(projectId, rep.id, "csv")}
                    download
                    className="inline-flex items-center gap-1 rounded border border-[#2A3240] bg-[#1B2230] px-2.5 py-1.5 font-mono text-zinc-200 hover:bg-[#2A3240]"
                  >
                    <Download className="h-3 w-3" /> Export CSV
                  </a>
                  <a
                    href={api.getReportExportUrl(projectId, rep.id, "html")}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 rounded border border-[#66E3C4]/50 bg-[#66E3C4]/10 px-2.5 py-1.5 font-mono text-[#66E3C4] hover:bg-[#66E3C4]/20"
                  >
                    <Printer className="h-3 w-3" /> Printable HTML / PDF
                  </a>
                </div>
              </div>
            ))}
          </div>
        )}

        {comparisons.length > 0 && (
          <div className="pt-2">
            <div className="mb-1.5 text-xs font-medium text-zinc-400">Saved Comparisons</div>
            <div className="flex flex-wrap gap-2">
              {comparisons.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setActiveComparison(c)}
                  className={`rounded border px-2.5 py-1 font-mono text-xs ${
                    activeComparison?.id === c.id
                      ? "border-[#66E3C4] bg-[#66E3C4]/15 text-[#66E3C4]"
                      : "border-[#2A3240] bg-[#090B10] text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  {c.name}
                </button>
              ))}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
