import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft, Info, Play, RefreshCw, Square } from "lucide-react";
import { api, ApiClientError } from "../../api/client";
import type {
  ArchitectureVersion,
  Experiment,
  ExperimentDetail,
  Project,
  ScenarioVersion,
} from "../../api/types";
import { resimulate, type PendingSimulation } from "./resimulate";
import { AnalyticsCharts } from "./AnalyticsCharts";
import { CostBottleneckPanel } from "./CostBottleneckPanel";
import { PlaybackHeatmapCanvas } from "./PlaybackHeatmapCanvas";

const TERMINAL_STATUSES = new Set(["succeeded", "failed", "cancelled"]);
const BASE_POLL_MS = 2500;
const MAX_POLL_MS = 30000;

function statusBadgeClass(status: Experiment["status"]): string {
  switch (status) {
    case "succeeded":
      return "border-[#34D399]/40 bg-[#34D399]/10 text-[#34D399]";
    case "running":
      return "border-[#66E3C4]/40 bg-[#66E3C4]/10 text-[#66E3C4]";
    case "queued":
    case "cancellation_requested":
      return "border-[#FBBF24]/40 bg-[#FBBF24]/10 text-[#FBBF24]";
    case "failed":
      return "border-[#F87171]/40 bg-[#F87171]/10 text-[#F87171]";
    case "cancelled":
      return "border-[#8B95A7]/40 bg-[#8B95A7]/10 text-[#8B95A7]";
  }
}

function makeIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `exp-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function ProjectWorkspacePage() {
  const { projectId } = useParams<{ projectId: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedExpId = searchParams.get("experiment");
  const requestedArchId = searchParams.get("arch");

  const [project, setProject] = useState<Project | null>(null);
  const [architectures, setArchitectures] = useState<ArchitectureVersion[]>([]);
  const [scenarios, setScenarios] = useState<ScenarioVersion[]>([]);
  const [experiments, setExperiments] = useState<Experiment[]>([]);
  const [selectedDetail, setSelectedDetail] = useState<ExperimentDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pollNotice, setPollNotice] = useState<string | null>(null);

  // Runner mode: custom saved architecture vs quick 3-node slice
  const [runnerMode, setRunnerMode] = useState<"custom" | "quick">(
    requestedArchId ? "custom" : "custom"
  );
  const [selectedArchId, setSelectedArchId] = useState<string>(requestedArchId ?? "");
  const [customDurationS, setCustomDurationS] = useState("20");
  const [customWarmupS, setCustomWarmupS] = useState("0");
  const [customDrainS, setCustomDrainS] = useState("0");
  const [customSeed, setCustomSeed] = useState("42");
  const [customReps, setCustomReps] = useState("1");

  // Quick 3-node slice inputs
  const [rateRps, setRateRps] = useState("2.0");
  const [appCap, setAppCap] = useState("1");
  const [appServiceS, setAppServiceS] = useState("0.1");
  const [dbServiceS, setDbServiceS] = useState("0.2");
  const [durationS, setDurationS] = useState("5.0");
  const [seed, setSeed] = useState("42");
  const [replications, setReplications] = useState("1");

  // Chaos Control Center
  const [injectFailure, setInjectFailure] = useState(false);
  const [failKind, setFailKind] = useState<"component_outage" | "network_degradation">(
    "component_outage"
  );
  const [failTarget, setFailTarget] = useState("db-1");
  const [failStartS, setFailStartS] = useState("1.0");
  const [failDurationS, setFailDurationS] = useState("2.0");
  const [failDropProb, setFailDropProb] = useState("0.0");

  const [baselineDetail, setBaselineDetail] = useState<ExperimentDetail | null>(null);
  const resimulating = useRef(false);
  const pendingSimulation = useRef<PendingSimulation>({});
  const [running, setRunning] = useState(false);

  const selectedIdRef = useRef<string | null>(requestedExpId);
  const mountedRef = useRef(true);
  const pollInFlightRef = useRef(false);
  const backoffDelayRef = useRef(BASE_POLL_MS);
  const submitIdempotencyRef = useRef<string | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (selectedDetail?.experiment.id) {
      selectedIdRef.current = selectedDetail.experiment.id;
    }
  }, [selectedDetail?.experiment.id]);

  const refresh = useCallback(
    async (opts?: { selectExperimentId?: string | null }) => {
      if (!projectId) return;
      const [p, a, s, e] = await Promise.all([
        api.getProject(projectId),
        api.listArchitectures(projectId),
        api.listScenarios(projectId),
        api.listExperiments(projectId),
      ]);
      if (!mountedRef.current) return;

      setProject(p);
      setArchitectures(a.items);
      setScenarios(s.items);
      setExperiments(e.items);
      setError(null);
      setPollNotice(null);

      setSelectedArchId((prev) => {
        if (requestedArchId && a.items.some((x) => x.id === requestedArchId)) return requestedArchId;
        if (prev && a.items.some((x) => x.id === prev)) return prev;
        return a.items[0]?.id ?? "";
      });
      if (a.items.length === 0) {
        setRunnerMode("quick");
      }

      const targetId = opts?.selectExperimentId ?? selectedIdRef.current ?? e.items[0]?.id ?? null;
      if (targetId && e.items.some((item) => item.id === targetId)) {
        const detail = await api.getExperiment(projectId, targetId);
        if (!mountedRef.current || (selectedIdRef.current && selectedIdRef.current !== targetId)) return;
        setSelectedDetail(detail);
        selectedIdRef.current = detail.experiment.id;
      }
    },
    [projectId, requestedArchId]
  );

  // Initial load + refresh when returning to page/tab
  useEffect(() => {
    refresh({ selectExperimentId: requestedExpId }).catch((err) => {
      if (!mountedRef.current) return;
      setError(err instanceof ApiClientError ? err.message : "Failed to load project workspace.");
    });

    const handleVisible = () => {
      if (document.visibilityState === "visible") {
        refresh().catch(() => {});
      }
    };
    document.addEventListener("visibilitychange", handleVisible);
    return () => document.removeEventListener("visibilitychange", handleVisible);
  }, [refresh, requestedExpId]);

  const hasActiveExperiments = useMemo(
    () =>
      experiments.some((exp) => !TERMINAL_STATUSES.has(exp.status)) ||
      (selectedDetail ? !TERMINAL_STATUSES.has(selectedDetail.experiment.status) : false),
    [experiments, selectedDetail]
  );

  // Automatic, race-free status polling while any experiment is queued or running
  useEffect(() => {
    if (!projectId || !hasActiveExperiments) {
      backoffDelayRef.current = BASE_POLL_MS;
      return;
    }

    let cancelled = false;
    let timer: number | undefined;

    const tick = async () => {
      if (cancelled || !mountedRef.current) return;
      if (pollInFlightRef.current) {
        timer = window.setTimeout(tick, backoffDelayRef.current);
        return;
      }

      pollInFlightRef.current = true;
      try {
        const expList = await api.listExperiments(projectId);
        if (cancelled || !mountedRef.current) return;
        setExperiments(expList.items);
        setPollNotice(null);
        backoffDelayRef.current = BASE_POLL_MS;

        const currentSelectedId = selectedIdRef.current;
        if (currentSelectedId) {
          const summary = expList.items.find((x) => x.id === currentSelectedId);
          const needsDetailRefresh =
            summary &&
            (!selectedDetail ||
              selectedDetail.experiment.id !== currentSelectedId ||
              selectedDetail.experiment.status !== summary.status ||
              (summary.status === "succeeded" && !selectedDetail.result));
          if (needsDetailRefresh) {
            const detail = await api.getExperiment(projectId, currentSelectedId);
            if (!cancelled && mountedRef.current && selectedIdRef.current === currentSelectedId) {
              setSelectedDetail(detail);
            }
          }
        }
      } catch (err) {
        if (cancelled || !mountedRef.current) return;
        const nextDelay = Math.min(MAX_POLL_MS, backoffDelayRef.current * 2);
        backoffDelayRef.current = nextDelay;
        if (err instanceof ApiClientError && (err.status === 429 || err.status === 503)) {
          setPollNotice(
            err.status === 429
              ? `Rate limit reached; retrying status refresh in ${Math.round(nextDelay / 1000)}s.`
              : `Simulation backend waking up; retrying in ${Math.round(nextDelay / 1000)}s.`
          );
        } else {
          setPollNotice(
            `Temporary connection issue while checking status; retrying in ${Math.round(nextDelay / 1000)}s.`
          );
        }
      } finally {
        pollInFlightRef.current = false;
        if (!cancelled && mountedRef.current) {
          timer = window.setTimeout(tick, backoffDelayRef.current);
        }
      }
    };

    timer = window.setTimeout(tick, backoffDelayRef.current);
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [hasActiveExperiments, projectId, selectedDetail]);

  const activeCustomArch = useMemo(
    () => architectures.find((a) => a.id === selectedArchId) ?? null,
    [architectures, selectedArchId]
  );

  const chaosTargets = useMemo(() => {
    if (runnerMode === "custom" && activeCustomArch) {
      if (failKind === "component_outage") {
        return activeCustomArch.nodes.map((n) => String(n.id ?? ""));
      }
      return activeCustomArch.edges.map((e) => String(e.id ?? ""));
    }
    return failKind === "component_outage" ? ["app-1", "db-1"] : ["e-1", "e-2"];
  }, [activeCustomArch, failKind, runnerMode]);

  async function handleRunCustomExperiment(e: FormEvent) {
    e.preventDefault();
    if (!projectId || !activeCustomArch || running) return;

    const dur = Number(customDurationS);
    const warmup = Number(customWarmupS || "0");
    const drain = Number(customDrainS || "0");
    const seedVal = Number(customSeed);
    const repsVal = Number(customReps);
    if (!Number.isFinite(dur) || dur <= 0) {
      setError("Duration must be greater than 0 seconds.");
      return;
    }
    if (!Number.isFinite(warmup) || warmup < 0 || !Number.isFinite(drain) || drain < 0) {
      setError("Warm-up and drain must be 0 or greater.");
      return;
    }
    if (!Number.isInteger(seedVal) || seedVal < 0) {
      setError("Seed must be a non-negative integer.");
      return;
    }
    if (!Number.isInteger(repsVal) || repsVal < 1 || repsVal > 20) {
      setError("Replications must be an integer between 1 and 20.");
      return;
    }

    setRunning(true);
    setError(null);
    const idemKey = submitIdempotencyRef.current ?? makeIdempotencyKey();
    submitIdempotencyRef.current = idemKey;
    try {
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
        architectureVersionId: activeCustomArch.id,
        name: `v${activeCustomArch.version} · ${dur}s (seed ${seedVal})${injectFailure ? " + Chaos" : ""}`,
        durationS: dur,
        warmupS: warmup,
        drainS: drain,
        seed: seedVal,
        failureEvents,
      });
      const sub = await api.submitExperiment(projectId, {
        architectureVersionId: activeCustomArch.id,
        scenarioVersionId: scen.id,
        replications: repsVal,
        idempotencyKey: idemKey,
      });
      submitIdempotencyRef.current = null;
      selectedIdRef.current = sub.experiment.id;
      setSearchParams({ experiment: sub.experiment.id }, { replace: true });
      await refresh({ selectExperimentId: sub.experiment.id });
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to submit simulation.");
    } finally {
      setRunning(false);
    }
  }

  async function handleRunQuickExperiment(e: FormEvent) {
    e.preventDefault();
    if (!projectId || running) return;
    setRunning(true);
    setError(null);
    const idemKey = submitIdempotencyRef.current ?? makeIdempotencyKey();
    submitIdempotencyRef.current = idemKey;
    try {
      const arch = await api.createArchitecture(projectId, {
        name: `Quick 3-Node Slice (${rateRps} RPS)`,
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
        name: `Quick ${durationS}s (seed ${seed})${injectFailure ? " + Failure" : ""}`,
        durationS: Number(durationS),
        seed: Number(seed),
        failureEvents,
      });
      const sub = await api.submitExperiment(projectId, {
        architectureVersionId: arch.id,
        scenarioVersionId: scen.id,
        replications: Number(replications) || 1,
        idempotencyKey: idemKey,
      });
      submitIdempotencyRef.current = null;
      selectedIdRef.current = sub.experiment.id;
      setSearchParams({ experiment: sub.experiment.id }, { replace: true });
      await refresh({ selectExperimentId: sub.experiment.id });
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to submit experiment.");
    } finally {
      setRunning(false);
    }
  }

  async function inspectExperiment(expId: string) {
    if (!projectId) return;
    selectedIdRef.current = expId;
    setSearchParams({ experiment: expId }, { replace: true });
    const detail = await api.getExperiment(projectId, expId);
    if (selectedIdRef.current === expId) { setSelectedDetail(detail); setBaselineDetail(null); }
  }

  async function cancelExp(expId: string) {
    if (!projectId) return;
    await api.cancelExperiment(projectId, expId);
    await refresh({ selectExperimentId: expId });
  }

  const selectedArch = useMemo(
    () =>
      selectedDetail
        ? architectures.find((a) => a.id === selectedDetail.experiment.architectureVersionId) ?? null
        : null,
    [architectures, selectedDetail]
  );

  const selectedScenario = useMemo(
    () =>
      selectedDetail
        ? scenarios.find((s) => s.id === selectedDetail.experiment.scenarioVersionId) ?? null
        : null,
    [scenarios, selectedDetail]
  );

  async function runFromBaseline(saved: ArchitectureVersion) {
    if (!projectId || !selectedScenario || !selectedDetail || resimulating.current) return;
    resimulating.current = true;
    setRunning(true);
    try {
      const baseline = selectedDetail;
      const sub = await resimulate(projectId, saved, selectedScenario, baseline, pendingSimulation.current);
      setBaselineDetail(baseline);
      selectedIdRef.current = sub.experiment.id;
      setSearchParams({ experiment: sub.experiment.id }, { replace: true });
      await refresh({ selectExperimentId: sub.experiment.id });
    } finally { resimulating.current = false; setRunning(false); }
  }

  const selectedTrafficRate = useMemo(() => {
    if (selectedScenario?.rateRpsOverride != null) return selectedScenario.rateRpsOverride;
    if (!selectedArch) return null;
    const src = selectedArch.nodes.find((n) => n.type === "traffic_source");
    return src && typeof src.rate_rps === "number" ? src.rate_rps : null;
  }, [selectedArch, selectedScenario]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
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
        <div className="flex flex-wrap items-center gap-2">
          <Link
            to={`/projects/${projectId}/designer`}
            className="inline-flex items-center gap-1.5 rounded border border-[#2A3240] bg-[#141923] px-3 py-1.5 text-xs font-medium text-[#F1F5F9] hover:border-[#66E3C4]"
          >
            Open Designer
          </Link>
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
            onClick={() => refresh().catch(() => {})}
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

      {pollNotice && (
        <div
          role="status"
          className="rounded-md border border-[#FBBF24]/40 bg-[#FBBF24]/10 px-3 py-2 text-xs text-[#FBBF24]"
        >
          {pollNotice}
        </div>
      )}

      <section className="rounded border border-[#2A3240] bg-[#141923] p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setRunnerMode("custom")}
              disabled={architectures.length === 0}
              className={`rounded px-3 py-1.5 text-xs font-medium border transition-colors ${
                runnerMode === "custom"
                  ? "border-[#66E3C4] bg-[#66E3C4]/10 text-[#66E3C4]"
                  : "border-[#2A3240] bg-[#090B10] text-[#8B95A7] hover:text-[#F1F5F9]"
              } disabled:opacity-40`}
            >
              Custom Architecture Simulation
            </button>
            <button
              type="button"
              onClick={() => setRunnerMode("quick")}
              className={`rounded px-3 py-1.5 text-xs font-medium border transition-colors ${
                runnerMode === "quick"
                  ? "border-[#66E3C4] bg-[#66E3C4]/10 text-[#66E3C4]"
                  : "border-[#2A3240] bg-[#090B10] text-[#8B95A7] hover:text-[#F1F5F9]"
              }`}
            >
              Quick 3-Node Slice
            </button>
          </div>
          <p className="text-[11px] text-[#8B95A7]">
            {runnerMode === "custom"
              ? "Simulates a saved Designer architecture version without altering it."
              : "Creates and simulates a standalone 3-node (Source → App → DB) architecture."}
          </p>
        </div>

        {runnerMode === "custom" && architectures.length > 0 ? (
          <form onSubmit={handleRunCustomExperiment} className="grid gap-3 sm:grid-cols-6 items-end">
            <div className="sm:col-span-2">
              <label htmlFor="custom-arch-select" className="block text-xs text-zinc-400 mb-1">
                Saved Architecture Version
              </label>
              <select
                id="custom-arch-select"
                value={selectedArchId}
                onChange={(e) => setSelectedArchId(e.target.value)}
                className="w-full rounded border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-[#F1F5F9]"
              >
                {architectures.map((a) => (
                  <option key={a.id} value={a.id}>
                    v{a.version} · {a.name} ({a.nodes.length} nodes, {a.edges.length} edges)
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="custom-dur" className="block text-xs text-zinc-400 mb-1">
                Duration (s)
              </label>
              <input
                id="custom-dur"
                type="number"
                step="0.5"
                min="0.5"
                value={customDurationS}
                onChange={(e) => setCustomDurationS(e.target.value)}
                className="w-full rounded border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-sm font-mono"
              />
            </div>
            <div>
              <label htmlFor="custom-warmup" className="block text-xs text-zinc-400 mb-1">
                Warm-up / Drain (s)
              </label>
              <div className="flex gap-1">
                <input
                  id="custom-warmup"
                  type="number"
                  step="0.5"
                  min="0"
                  aria-label="Warm-up seconds"
                  value={customWarmupS}
                  onChange={(e) => setCustomWarmupS(e.target.value)}
                  className="w-1/2 rounded border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-sm font-mono"
                />
                <input
                  id="custom-drain"
                  type="number"
                  step="0.5"
                  min="0"
                  aria-label="Drain seconds"
                  value={customDrainS}
                  onChange={(e) => setCustomDrainS(e.target.value)}
                  className="w-1/2 rounded border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-sm font-mono"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Seed / Reps</label>
              <div className="flex gap-1">
                <input
                  type="number"
                  min="0"
                  aria-label="Custom seed"
                  value={customSeed}
                  onChange={(e) => setCustomSeed(e.target.value)}
                  className="w-1/2 rounded border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-sm font-mono"
                />
                <input
                  type="number"
                  min="1"
                  max="20"
                  aria-label="Custom replications"
                  value={customReps}
                  onChange={(e) => setCustomReps(e.target.value)}
                  className="w-1/2 rounded border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-sm font-mono"
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={running || !activeCustomArch}
              className="inline-flex items-center justify-center gap-1.5 rounded bg-[#66E3C4] px-3 py-2 text-sm font-medium text-[#090B10] hover:bg-[#52D1B2] disabled:opacity-50"
            >
              <Play className="h-4 w-4" />
              {running ? "Submitting..." : "Run Simulation"}
            </button>
          </form>
        ) : (
          <form onSubmit={handleRunQuickExperiment} className="grid gap-3 sm:grid-cols-6 items-end">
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
        )}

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
                  setFailTarget(
                    chaosTargets.find((t) => t.startsWith("app")) ?? chaosTargets[0] ?? "app-1"
                  );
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
                  setFailTarget(
                    chaosTargets.find((t) => t.startsWith("db")) ?? chaosTargets[0] ?? "db-1"
                  );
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
                  list="chaos-target-options"
                  value={failTarget}
                  onChange={(e) => setFailTarget(e.target.value)}
                  className="w-full rounded border border-[#2A3240] bg-[#090B10] px-2 py-1 font-mono text-xs text-[#F1F5F9]"
                />
                <datalist id="chaos-target-options">
                  {chaosTargets.map((t) => (
                    <option key={t} value={t} />
                  ))}
                </datalist>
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

      <div className="space-y-6">
        <section className="space-y-3 min-w-0">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-medium text-zinc-300">Experiments</h2>
            {hasActiveExperiments && (
              <span className="font-mono text-[11px] text-[#66E3C4]">Auto-refreshing</span>
            )}
          </div>
          {experiments.length === 0 ? (
            <div className="rounded-lg border border-dashed border-zinc-800 p-6 text-center text-xs text-zinc-500">
              No experiments queued yet.
            </div>
          ) : (
            <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 max-h-60 overflow-y-auto rounded-lg border border-zinc-800 bg-zinc-900/40">
              {experiments.map((exp) => {
                const expArch = architectures.find((a) => a.id === exp.architectureVersionId);
                const isSelected = selectedDetail?.experiment.id === exp.id;
                return (
                  <li
                    key={exp.id}
                    className={`flex items-center justify-between gap-2 p-3 text-sm transition-colors ${
                      isSelected ? "bg-[#1B2230]" : ""
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => inspectExperiment(exp.id)}
                      className="text-left hover:underline font-mono text-xs text-zinc-200 min-w-0 flex-1"
                    >
                      <div className="flex items-center gap-2 flex-wrap">
                        <span>{exp.id.slice(0, 8)}</span>
                        <span
                          className={`rounded border px-1.5 py-0.5 text-[10px] ${statusBadgeClass(exp.status)}`}
                        >
                          {exp.status}
                        </span>
                      </div>
                      <div className="mt-1 text-[11px] text-[#8B95A7] truncate">
                        {expArch ? `v${expArch.version} (${expArch.nodes.length}n/${expArch.edges.length}e)` : "Arch"} · seed {exp.seed}
                      </div>
                    </button>
                    {(exp.status === "queued" || exp.status === "running") && (
                      <button
                        type="button"
                        onClick={() => cancelExp(exp.id)}
                        className="inline-flex items-center gap-1 rounded border border-zinc-700 px-2 py-1 text-xs text-zinc-300 hover:bg-zinc-800 shrink-0"
                      >
                        <Square className="h-3 w-3" /> Cancel
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="space-y-4 lg:col-span-2 min-w-0">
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
                className="max-w-full rounded border border-[#2A3240] bg-[#141923] px-2.5 py-1 font-mono text-xs text-[#F1F5F9]"
              >
                <option value="">Compare Baseline...</option>
                {experiments
                  .filter((e) => e.status === "succeeded" && e.id !== selectedDetail.experiment.id)
                  .map((e) => (
                    <option key={e.id} value={e.id}>
                      Baseline {e.id.slice(0, 8)} · v{architectures.find(a => a.id === e.architectureVersionId)?.version ?? "?"} · seed {e.seed}
                    </option>
                  ))}
              </select>
            )}
          </div>

          {selectedDetail?.result && selectedScenario && activeCustomArch && <button type="button" disabled={running} onClick={() => runFromBaseline(activeCustomArch).catch(err => setError(err instanceof Error ? err.message : "Unable to re-simulate."))} className="rounded border border-[#66E3C4] px-3 py-2 text-xs text-[#66E3C4] disabled:opacity-40">Re-simulate selected version with this result’s settings</button>}
          {selectedDetail && selectedArchId !== selectedDetail.experiment.architectureVersionId && <p role="status" className="rounded border border-[#FBBF24]/40 p-3 text-xs text-[#FBBF24]">Results below belong to Architecture v{selectedArch?.version ?? "?"}; the run form above targets v{activeCustomArch?.version ?? "?"}. Changing that form does not change these results.</p>}
          {selectedDetail && (
            <div className="rounded border border-[#2A3240] bg-[#141923] p-3 text-xs grid gap-2 sm:grid-cols-4">
              <div>
                <span className="text-[10px] font-mono text-[#8B95A7] block">Architecture</span>
                <span className="font-mono text-[#F1F5F9]">
                  {selectedArch
                    ? `v${selectedArch.version} · ${selectedArch.nodes.length}n/${selectedArch.edges.length}e`
                    : selectedDetail.experiment.architectureVersionId.slice(0, 8)}
                </span>
              </div>
              <div>
                <span className="text-[10px] font-mono text-[#8B95A7] block">Scenario &amp; Horizon</span>
                <span className="font-mono text-[#F1F5F9]">
                  {selectedScenario
                    ? `${selectedScenario.durationS}s (w:${selectedScenario.warmupS ?? 0}s, d:${selectedScenario.drainS ?? 0}s)`
                    : `seed ${selectedDetail.experiment.seed}`}
                </span>
              </div>
              <div>
                <span className="text-[10px] font-mono text-[#8B95A7] block">Workload &amp; Seed</span>
                <span className="font-mono text-[#F1F5F9]">
                  {selectedTrafficRate !== null ? `${selectedTrafficRate} RPS · ` : ""}seed{" "}
                  {selectedDetail.experiment.seed}
                </span>
              </div>
              <div>
                <span className="text-[10px] font-mono text-[#8B95A7] block">Execution Status</span>
                <span
                  className={`inline-block mt-0.5 rounded border px-1.5 py-0.5 font-mono text-[10px] ${statusBadgeClass(
                    selectedDetail.experiment.status
                  )}`}
                >
                  {selectedDetail.experiment.status}
                </span>
              </div>
            </div>
          )}

          {selectedDetail?.result && baselineDetail?.result && <p className="text-xs text-[#8B95A7]">Comparing candidate {selectedDetail.experiment.id.slice(0, 8)} against baseline {baselineDetail.experiment.id.slice(0, 8)}. Deltas are observations, not proof of improvement; verify equal workload, horizon, seed, replications, failures and pricing. Latencies include successful requests only.</p>}
          {selectedDetail?.result && baselineDetail?.result && (
            <div className="rounded border border-[#818CF8]/40 bg-[#141923] p-3 font-mono text-xs tabular-nums grid grid-cols-2 sm:grid-cols-6 gap-3">
              <div>
                <span className="text-[#8B95A7] block text-[10px]">Throughput Δ</span>
                <span>
                  {(selectedDetail.result.throughput_rps - baselineDetail.result.throughput_rps) >= 0 ? "+" : ""}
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
              <div>
                <span className="text-[#8B95A7] block text-[10px]">P95 Latency Δ</span>
                <span>
                  {selectedDetail.result.p95_latency_s !== null && baselineDetail.result.p95_latency_s !== null
                    ? `${((selectedDetail.result.p95_latency_s - baselineDetail.result.p95_latency_s) * 1000).toFixed(1)} ms`
                    : "N/A"}
                </span>
              </div>
              <div>
                <span className="text-[#8B95A7] block text-[10px]">Success Rate Δ</span>
                <span>
                  {(((selectedDetail.result.success_rate ?? 0) - (baselineDetail.result.success_rate ?? 0)) * 100).toFixed(1)}%
                </span>
              </div>
              <div>
                <span className="text-[#8B95A7] block text-[10px]">Rejected Δ</span>
                <span>{selectedDetail.result.rejected - baselineDetail.result.rejected}</span>
              </div>
              <div>
                <span className="text-[#8B95A7] block text-[10px]">Monthly Cost Δ</span>
                <span>
                  {selectedDetail.result.cost_estimate?.monthly_estimated_cost &&
                  baselineDetail.result.cost_estimate?.monthly_estimated_cost
                    ? `$${(
                        Number(selectedDetail.result.cost_estimate.monthly_estimated_cost) -
                        Number(baselineDetail.result.cost_estimate.monthly_estimated_cost)
                      ).toFixed(2)}`
                    : "N/A"}
                </span>
              </div>
            </div>
          )}

          {selectedDetail?.result ? (
            <div className="space-y-4">
              <AnalyticsCharts result={selectedDetail.result} />
              <CostBottleneckPanel
                key={selectedDetail.experiment.id}
                onResimulate={selectedScenario ? runFromBaseline : undefined}
                cost={selectedDetail.result.cost_estimate}
                bottlenecks={selectedDetail.result.bottlenecks}
                result={selectedDetail.result}
                projectId={projectId}
                architecture={selectedArch}
                onAppliedVersion={(saved) => {
                  setArchitectures((prev) => [saved, ...prev]);
                  setSelectedArchId(saved.id);
                  setRunnerMode("custom");
                }}
              />
              {selectedArch ? (
                <PlaybackHeatmapCanvas architecture={selectedArch} result={selectedDetail.result} />
              ) : null}
            </div>
          ) : (
            <div className="rounded-lg border border-dashed border-zinc-800 p-6 text-center text-xs text-zinc-400 space-y-1.5">
              {selectedDetail ? (
                <>
                  <div className="inline-flex items-center gap-1.5 font-medium text-[#F1F5F9]">
                    <Info className="h-3.5 w-3.5 text-[#66E3C4]" />
                    <span>Simulation progress</span>
                  </div>
                  <p>
                    {selectedDetail.experiment.status === "queued" &&
                      "Queued for the background simulation worker. Status updates automatically."}
                    {selectedDetail.experiment.status === "running" &&
                      "Simulation running in the background worker. Status updates automatically (simulated time is independent of wall-clock time)."}
                    {selectedDetail.experiment.status === "cancellation_requested" &&
                      "Cancellation requested; waiting for worker acknowledgement."}
                    {selectedDetail.experiment.status === "failed" &&
                      (selectedDetail.experiment.error?.message ?? "Simulation failed.")}
                    {selectedDetail.experiment.status === "cancelled" &&
                      "Experiment was cancelled before completion."}
                  </p>
                </>
              ) : (
                "Select an experiment to inspect analytics, confidence intervals, and simulated replay."
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
