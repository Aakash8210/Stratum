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
      const scen = await api.createScenario(projectId, {
        architectureVersionId: arch.id,
        name: `Run ${durationS}s (seed ${seed})`,
        durationS: Number(durationS),
        seed: Number(seed),
      });
      const sub = await api.submitExperiment(projectId, {
        architectureVersionId: arch.id,
        scenarioVersionId: scen.id,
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
        <button
          type="button"
          onClick={refresh}
          className="inline-flex items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
        >
          <RefreshCw className="h-3.5 w-3.5" /> Refresh
        </button>
      </div>

      {error && (
        <div role="alert" className="rounded-md border border-red-900/60 bg-red-950/50 p-3 text-sm text-red-200">
          {error}
        </div>
      )}

      <section className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-5">
        <h2 className="text-sm font-medium text-zinc-200 mb-4">
          Submit Vertical-Slice Simulation (Traffic Source → App Server → Database)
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
            <label className="block text-xs text-zinc-400 mb-1">Duration (s) / Seed</label>
            <div className="flex gap-1">
              <input
                type="number"
                step="0.5"
                value={durationS}
                onChange={(e) => setDurationS(e.target.value)}
                className="w-1/2 rounded border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-sm font-mono"
              />
              <input
                type="number"
                value={seed}
                onChange={(e) => setSeed(e.target.value)}
                className="w-1/2 rounded border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-sm font-mono"
              />
            </div>
          </div>
          <button
            type="submit"
            disabled={running}
            className="inline-flex items-center justify-center gap-1.5 rounded-md bg-blue-600 px-3 py-2 text-sm font-medium text-white hover:bg-blue-500 disabled:opacity-50"
          >
            <Play className="h-4 w-4" />
            {running ? "Submitting..." : "Run Experiment"}
          </button>
        </form>
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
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

        <section className="space-y-3">
          <h2 className="text-sm font-medium text-zinc-300">Experiment Result</h2>
          {selectedDetail?.result ? (
            <div className="rounded-lg border border-[#2A3240] bg-[#141923] p-4 font-mono text-xs space-y-3 tabular-nums">
              <div className="grid grid-cols-2 gap-2">
                <div>Generated: {selectedDetail.result.generated}</div>
                <div>Successful: {selectedDetail.result.successful}</div>
                <div>Rejected: {selectedDetail.result.rejected}</div>
                <div>Timed out: {selectedDetail.result.timed_out}</div>
                <div>Unfinished: {selectedDetail.result.unfinished}</div>
                <div>Throughput: {selectedDetail.result.throughput_rps.toFixed(2)} RPS</div>
                <div>
                  Mean Latency:{" "}
                  {selectedDetail.result.mean_latency_s !== null
                    ? `${(selectedDetail.result.mean_latency_s * 1000).toFixed(1)} ms`
                    : "N/A"}
                </div>
                <div>
                  P95 Latency:{" "}
                  {selectedDetail.result.p95_latency_s !== null
                    ? `${(selectedDetail.result.p95_latency_s * 1000).toFixed(1)} ms`
                    : "N/A"}
                </div>
              </div>

              {selectedDetail.result.async_metrics &&
                selectedDetail.result.async_metrics.submission_attempts > 0 && (
                  <div className="border-t border-[#2A3240] pt-2 space-y-1">
                    <div className="text-[#818CF8]">Async Jobs (Separate from Foreground)</div>
                    <div>
                      Attempts: {selectedDetail.result.async_metrics.submission_attempts} ·
                      Accepted: {selectedDetail.result.async_metrics.accepted_jobs} ·
                      Completed: {selectedDetail.result.async_metrics.completed_jobs} ·
                      Rejected: {selectedDetail.result.async_metrics.rejected_submissions} ·
                      Unfinished: {selectedDetail.result.async_metrics.unfinished_jobs}
                    </div>
                  </div>
                )}

              {selectedDetail.result.cache_metrics &&
                Object.values(selectedDetail.result.cache_metrics).map((cm) => (
                  <div key={cm.node_id} className="border-t border-[#2A3240] pt-2">
                    <div className="text-[#66E3C4]">Cache ({cm.node_id})</div>
                    <div>
                      Lookups: {cm.lookups} · Hits: {cm.hits} · Misses: {cm.misses} · Hit Ratio:{" "}
                      {cm.observed_hit_ratio !== null
                        ? `${(cm.observed_hit_ratio * 100).toFixed(1)}%`
                        : "N/A"}
                    </div>
                  </div>
                ))}

              {selectedDetail.result.components && (
                <div className="border-t border-[#2A3240] pt-2 space-y-1">
                  <div className="text-[#8B95A7]">Component Utilization</div>
                  {Object.values(selectedDetail.result.components).map((comp) => (
                    <div key={comp.node_id} className="flex justify-between">
                      <span>{comp.node_id} ({comp.node_type})</span>
                      <span>
                        occ {(comp.utilization * 100).toFixed(1)}% · svc{" "}
                        {(comp.local_service_utilization * 100).toFixed(1)}%
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="rounded-lg border border-dashed border-zinc-800 p-6 text-center text-xs text-zinc-500">
              {selectedDetail
                ? `Status: ${selectedDetail.experiment.status}. Ensure start-worker.sh is running to execute queued jobs.`
                : "Select an experiment to inspect results."}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
