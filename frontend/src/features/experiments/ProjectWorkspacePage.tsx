import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, Play, RefreshCw, Square } from "lucide-react";
import { api, ApiClientError } from "../../api/client";
import type {
  ArchitectureVersion,
  Experiment,
  ExperimentDetail,
  Project,
  ScenarioVersion,
} from "../../api/types";
import { AnalyticsCharts } from "./AnalyticsCharts";
import { CostBottleneckPanel } from "./CostBottleneckPanel";
import { PlaybackHeatmapCanvas } from "./PlaybackHeatmapCanvas";

export function ProjectWorkspacePage() {
  const { projectId } = useParams<{ projectId: string }>();
  const [project, setProject] = useState<Project | null>(null);
  const [architectures, setArchitectures] = useState<ArchitectureVersion[]>([]);
  const [scenarios, setScenarios] = useState<ScenarioVersion[]>([]);
  const [experiments, setExperiments] = useState<Experiment[]>([]);
  const [selectedDetail, setSelectedDetail] = useState<ExperimentDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [rateRps, setRateRps] = useState("2.0");
  const [appCap, setAppCap] = useState("1");
  const [appServiceS, setAppServiceS] = useState("0.1");
  const [dbServiceS, setDbServiceS] = useState("0.2");
  const [durationS, setDurationS] = useState("5.0");
  const [seed, setSeed] = useState("42");
  const [replications, setReplications] = useState("1");
  const [injectFailure, setInjectFailure] = useState(false);
  const [failKind, setFailKind] = useState<"component_outage" | "network_degradation">("component_outage");
  const [failTarget, setFailTarget] = useState("db-1");
  const [failStartS, setFailStartS] = useState("1.0");
  const [failDurationS, setFailDurationS] = useState("2.0");
  const [failDropProb, setFailDropProb] = useState("0.0");
  const [baselineDetail, setBaselineDetail] = useState<ExperimentDetail | null>(null);
  const [running, setRunning] = useState(false);

  const refresh = useCallback(async () => {
    if (!projectId) return;
    try {
      const [p, a, s, e] = await Promise.all([
        api.getProject(projectId),
        api.listArchitectures(projectId),
        api.listScenarios(projectId),
        api.listExperiments(projectId),
      ]);
      setProject(p);
      setArchitectures(a.items);
      setScenarios(s.items);
      setExperiments(e.items);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to load project workspace.");
    }
  }, [projectId]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  async function handleRunExperiment(e: FormEvent) {
    e.preventDefault();
    if (!projectId) return;
    setRunning(true);
    setError(null);
    try {
      const arch = await api.createArchitecture(projectId, {
        name: `Slice ${rateRps} RPS`,
        nodes: [
          { id: "src-1", type: "traffic_source", rate_rps: Number(rateRps) },
          {
            id: "app-1",
            type: "app_server",
            capacity: Number(appCap),
            queue_capacity: 10,
            service_time_s: Number(appServiceS),
          },
          {
            id: "db-1",
            type: "database",
            capacity: 1,
            queue_capacity: 10,
            service_time_s: Number(dbServiceS),
          },
        ],
        edges: [
          { id: "e-1", source: "src-1", target: "app-1" },
          { id: "e-2", source: "app-1", target: "db-1" },
        ],
      });
      const failureEvents = injectFailure
        ? [
            {
              id: "f-ui-1",
              kind: failKind,
              target_id: failTarget.trim(),
              start_s: Number(failStartS) || 0,
              duration_s: Number(failDurationS) || 1,
              extra_latency_s: failKind === "network_degradation" ? 0.05 : 0,
              drop_probability: failKind === "network_degradation" ? Number(failDropProb) || 0 : 0,
            },
          ]
        : [];
      const scen = await api.createScenario(projectId, {
        architectureVersionId: arch.id,
        name: `Run ${durationS}s (seed ${seed})${injectFailure ? " + Failure" : ""}`,
        durationS: Number(durationS),
        seed: Number(seed),
        failureEvents,
      });
      const sub = await api.submitExperiment(projectId, {
        architectureVersionId: arch.id,
        scenarioVersionId: scen.id,
        replications: Number(replications) || 1,
      });
      await refresh();
      const detail = await api.getExperiment(projectId, sub.experiment.id);
      setSelectedDetail(detail);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to submit experiment.");
    } finally {
      setRunning(false);
    }
  }

  async function inspectExperiment(expId: string) {
    if (!projectId) return;
    const detail = await api.getExperiment(projectId, expId);
    setSelectedDetail(detail);
  }

  async function cancelExp(expId: string) {
    if (!projectId) return;
    await api.cancelExperiment(projectId, expId);
    await refresh();
    await inspectExperiment(expId);
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div className="space-y-1">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-zinc-200"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back to Projects
          </Link>
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-100">
            {project?.name ?? "Project Workspace"}
          </h1>
          <p className="text-xs font-mono text-zinc-400">
            {architectures.length} architecture versions · {scenarios.length} scenarios ·{" "}
            {experiments.length} experiments
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link
            to={`/projects/${projectId}/optimize`}
            className="inline-flex items-center gap-1.5 rounded border border-[#66E3C4]/60 bg-[#66E3C4]/10 px-3 py-1.5 text-xs font-medium text-[#66E3C4] hover:bg-[#66E3C4]/20"
          >
            Optimize
          </Link>
          <Link
            to={`/projects/${projectId}/reports`}
            className="inline-flex items-center gap-1.5 rounded border border-[#818CF8]/60 bg-[#818CF8]/10 px-3 py-1.5 text-xs font-medium text-[#818CF8] hover:bg-[#818CF8]/20"
          >
            Reports
          </Link>
          <button
            type="button"
            onClick={refresh}
            className="inline-flex items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded-md border border-red-900/60 bg-red-950/50 p-3 text-sm text-red-200">
          {error}
        </div>
      )}

      <section className="rounded border border-[#2A3240] bg-[#141923] p-5">
        <h2 className="text-xs font-medium text-[#8B95A7] mb-4">
          Submit Quick Simulation (Traffic Source → App Server → Database)
        </h2>
        <form onSubmit={handleRunExperiment} className="grid gap-3 sm:grid-cols-6 items-end">
          <div>
            <label className="block text-xs text-zinc-400 mb-1">Rate (RPS)</label>
            <input
              type="number"
              step="0.1"
              value={rateRps}
              onChange={(e) => setRateRps(e.target.value)}
              className="w-full rounded border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-sm font-mono"
            />
          </div>
          <div>
            <label className="block text-xs text-zinc-400 mb-1">App Capacity</label>
            <input
              type="number"
              value={appCap}
              onChange={(e) => setAppCap(e.target.value)}
              className="w-full rounded border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-sm font-mono"
            />
          </div>
          <div>
            <label className="block text-xs text-zinc-400 mb-1">App Service (s)</label>
            <input
              type="number"
              step="0.01"
              value={appServiceS}
              onChange={(e) => setAppServiceS(e.target.value)}
              className="w-full rounded border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-sm font-mono"
            />
          </div>
          <div>
            <label className="block text-xs text-zinc-400 mb-1">DB Service (s)</label>
            <input
              type="number"
              step="0.01"
              value={dbServiceS}
              onChange={(e) => setDbServiceS(e.target.value)}
              className="w-full rounded border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-sm font-mono"
            />
          </div>
          <div>
            <label className="block text-xs text-zinc-400 mb-1">Duration / Seed / Reps</label>
            <div className="flex gap-1">
              <input
                type="number"
                step="0.5"
                value={durationS}
                onChange={(e) => setDurationS(e.target.value)}
                aria-label="Duration seconds"
                className="w-1/3 rounded border border-zinc-700 bg-zinc-950 px-1.5 py-1.5 text-sm font-mono"
              />
              <input
                type="number"
                value={seed}
                onChange={(e) => setSeed(e.target.value)}
                aria-label="Random seed"
                className="w-1/3 rounded border border-zinc-700 bg-zinc-950 px-1.5 py-1.5 text-sm font-mono"
              />
              <input
                type="number"
                min="1"
                max="20"
                value={replications}
                onChange={(e) => setReplications(e.target.value)}
                aria-label="Replications"
                className="w-1/3 rounded border border-zinc-700 bg-zinc-950 px-1.5 py-1.5 text-sm font-mono"
              />
            </div>
          </div>
          <button
            type="submit"
            disabled={running}
            className="inline-flex items-center justify-center gap-1.5 rounded bg-[#66E3C4] px-3 py-2 text-sm font-medium text-[#090B10] hover:bg-[#52D1B2] disabled:opacity-50"
          >
            <Play className="h-4 w-4" />
            {running ? "Submitting..." : "Run Experiment"}
          </button>
        </form>

        <div className="mt-4 border-t border-[#2A3240] pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="inline-flex items-center gap-2 text-xs text-[#F1F5F9] cursor-pointer">
              <input
                type="checkbox"
                checked={injectFailure}
                onChange={(e) => setInjectFailure(e.target.checked)}
                className="accent-[#66E3C4]"
              />
              Chaos Control Center — Scheduled Failure / Network Degradation
            </label>
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono">
              <button
                type="button"
                onClick={() => {
                  setInjectFailure(true);
                  setFailKind("component_outage");
                  setFailTarget("app-1");
                  setFailStartS("5");
                  setFailDurationS("4");
                }}
                className="rounded border border-[#2A3240] bg-[#090B10] px-2 py-0.5 text-[#F1F5F9] hover:border-[#FBBF24]"
              >
                + App Outage (5s–9s)
              </button>
              <button
                type="button"
                onClick={() => {
                  setInjectFailure(true);
                  setFailKind("component_outage");
                  setFailTarget("db-1");
                  setFailStartS("6");
                  setFailDurationS("4");
                }}
                className="rounded border border-[#2A3240] bg-[#090B10] px-2 py-0.5 text-[#F1F5F9] hover:border-[#FBBF24]"
              >
                + DB Outage (6s–10s)
              </button>
              <button
                type="button"
                onClick={() => {
                  setInjectFailure(true);
                  setFailKind("network_degradation");
                  setFailTarget("e-2");
                  setFailStartS("4");
                  setFailDurationS("6");
                  setFailDropProb("0.25");
                }}
                className="rounded border border-[#2A3240] bg-[#090B10] px-2 py-0.5 text-[#F1F5F9] hover:border-[#FBBF24]"
              >
                + Link Degradation (25% drop)
              </button>
            </div>
          </div>
          {injectFailure && (
            <div className="mt-3 grid gap-3 sm:grid-cols-5">
              <div>
                <label className="block text-[11px] text-[#8B95A7] mb-1">Kind</label>
                <select
                  value={failKind}
                  onChange={(e) => {
                    const k = e.target.value as "component_outage" | "network_degradation";
                    setFailKind(k);
                    setFailTarget(k === "component_outage" ? "db-1" : "e-2");
                  }}
                  className="w-full rounded border border-[#2A3240] bg-[#090B10] px-2 py-1 text-xs text-[#F1F5F9]"
                >
                  <option value="component_outage">Component Outage</option>
                  <option value="network_degradation">Network Degradation</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-[#8B95A7] mb-1">Target ID</label>
                <input
                  type="text"
                  value={failTarget}
                  onChange={(e) => setFailTarget(e.target.value)}
                  className="w-full rounded border border-[#2A3240] bg-[#090B10] px-2 py-1 font-mono text-xs text-[#F1F5F9]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#8B95A7] mb-1">Start (s)</label>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  value={failStartS}
                  onChange={(e) => setFailStartS(e.target.value)}
                  className="w-full rounded border border-[#2A3240] bg-[#090B10] px-2 py-1 font-mono text-xs text-[#F1F5F9]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#8B95A7] mb-1">Duration (s)</label>
                <input
                  type="number"
                  step="0.5"
                  min="0.1"
                  value={failDurationS}
                  onChange={(e) => setFailDurationS(e.target.value)}
                  className="w-full rounded border border-[#2A3240] bg-[#090B10] px-2 py-1 font-mono text-xs text-[#F1F5F9]"
                />
              </div>
              {failKind === "network_degradation" && (
                <div>
                  <label className="block text-[11px] text-[#8B95A7] mb-1">Drop Prob (0..1)</label>
                  <input
                    type="number"
                    step="0.05"
                    min="0"
                    max="1"
                    value={failDropProb}
                    onChange={(e) => setFailDropProb(e.target.value)}
                    className="w-full rounded border border-[#2A3240] bg-[#090B10] px-2 py-1 font-mono text-xs text-[#F1F5F9]"
                  />
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-3">
        <section className="space-y-3">
          <h2 className="text-sm font-medium text-zinc-300">Experiments</h2>
          {experiments.length === 0 ? (
            <div className="rounded-lg border border-dashed border-zinc-800 p-6 text-center text-xs text-zinc-500">
              No experiments queued yet.
            </div>
          ) : (
            <ul className="divide-y divide-zinc-800 rounded-lg border border-zinc-800 bg-zinc-900/40">
              {experiments.map((exp) => (
                <li key={exp.id} className="flex items-center justify-between p-3 text-sm">
                  <button
                    type="button"
                    onClick={() => inspectExperiment(exp.id)}
                    className="text-left hover:underline font-mono text-xs text-zinc-200"
                  >
                    {exp.id.slice(0, 8)} · seed {exp.seed} ·{" "}
                    <span className="text-blue-400">{exp.status}</span>
                  </button>
                  {(exp.status === "queued" || exp.status === "running") && (
                    <button
                      type="button"
                      onClick={() => cancelExp(exp.id)}
                      className="inline-flex items-center gap-1 rounded border border-zinc-700 px-2 py-1 text-xs text-zinc-300 hover:bg-zinc-800"
                    >
                      <Square className="h-3 w-3" /> Cancel
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="space-y-4 lg:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-medium text-zinc-300">Performance Analytics &amp; Replay</h2>
            {selectedDetail?.result && experiments.filter((e) => e.status === "succeeded").length > 1 && (
              <select
                aria-label="Compare against baseline"
                value={baselineDetail?.experiment.id ?? ""}
                onChange={async (e) => {
                  if (!projectId || !e.target.value) {
                    setBaselineDetail(null);
                    return;
                  }
                  const b = await api.getExperiment(projectId, e.target.value);
                  setBaselineDetail(b);
                }}
                className="rounded border border-[#2A3240] bg-[#141923] px-2.5 py-1 font-mono text-xs text-[#F1F5F9]"
              >
                <option value="">Compare Baseline...</option>
                {experiments
                  .filter((e) => e.status === "succeeded" && e.id !== selectedDetail.experiment.id)
                  .map((e) => (
                    <option key={e.id} value={e.id}>
                      Baseline {e.id.slice(0, 8)} (seed {e.seed})
                    </option>
                  ))}
              </select>
            )}
          </div>
          {selectedDetail?.result && baselineDetail?.result && (
            <div className="rounded border border-[#818CF8]/40 bg-[#141923] p-3 font-mono text-xs tabular-nums grid grid-cols-3 gap-3">
              <div>
                <span className="text-[#8B95A7] block text-[10px]">Success Rate Δ</span>
                <span>
                  {(((selectedDetail.result.success_rate ?? 0) - (baselineDetail.result.success_rate ?? 0)) * 100).toFixed(1)}%
                </span>
              </div>
              <div>
                <span className="text-[#8B95A7] block text-[10px]">Throughput Δ</span>
                <span>
                  {(selectedDetail.result.throughput_rps - baselineDetail.result.throughput_rps).toFixed(2)} req/s
                </span>
              </div>
              <div>
                <span className="text-[#8B95A7] block text-[10px]">Mean Latency Δ</span>
                <span>
                  {selectedDetail.result.mean_latency_s !== null && baselineDetail.result.mean_latency_s !== null
                    ? `${((selectedDetail.result.mean_latency_s - baselineDetail.result.mean_latency_s) * 1000).toFixed(1)} ms`
                    : "N/A"}
                </span>
              </div>
            </div>
          )}
          {selectedDetail?.result ? (
            <div className="space-y-4">
              <AnalyticsCharts result={selectedDetail.result} />
              <CostBottleneckPanel
                cost={selectedDetail.result.cost_estimate}
                bottlenecks={selectedDetail.result.bottlenecks}
                result={selectedDetail.result}
              />
              {(() => {
                const arch = architectures.find(
                  (a) => a.id === selectedDetail.experiment.architectureVersionId
                );
                return arch ? (
                  <PlaybackHeatmapCanvas architecture={arch} result={selectedDetail.result} />
                ) : null;
              })()}
            </div>
          ) : (
            <div className="rounded-lg border border-dashed border-zinc-800 p-6 text-center text-xs text-zinc-500">
              {selectedDetail
                ? `Status: ${selectedDetail.experiment.status}. Ensure start-worker.sh is running to execute queued jobs.`
                : "Select an experiment to inspect analytics, confidence intervals, and simulated replay."}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
