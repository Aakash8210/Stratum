import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, CheckCircle2, Play, Save, SlidersHorizontal } from "lucide-react";
import {
  CartesianGrid,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api, ApiClientError } from "../../api/client";
import type {
  ArchitectureVersion,
  OptimizationStudy,
  Project,
  ScenarioVersion,
} from "../../api/types";

export function OptimizationPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const navigate = useNavigate();

  const [project, setProject] = useState<Project | null>(null);
  const [architectures, setArchitectures] = useState<ArchitectureVersion[]>([]);
  const [scenarios, setScenarios] = useState<ScenarioVersion[]>([]);
  const [studies, setStudies] = useState<OptimizationStudy[]>([]);
  const [selectedStudy, setSelectedStudy] = useState<OptimizationStudy | null>(null);

  const [archId, setArchId] = useState("");
  const [scenId, setScenId] = useState("");
  const [maxBudget, setMaxBudget] = useState("250");
  const [maxP95Ms, setMaxP95Ms] = useState("500");
  const [minTput, setMinTput] = useState("1.5");
  const [minSuccessPct, setMinSuccessPct] = useState("95");
  const [running, setRunning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!projectId) return;
    try {
      const [p, a, s, o] = await Promise.all([
        api.getProject(projectId),
        api.listArchitectures(projectId),
        api.listScenarios(projectId),
        api.listOptimizations(projectId),
      ]);
      setProject(p);
      setArchitectures(a.items);
      setScenarios(s.items);
      setStudies(o.items);
      if (a.items.length > 0 && !archId) setArchId(a.items[0].id);
      if (s.items.length > 0 && !scenId) setScenId(s.items[0].id);
      if (o.items.length > 0 && !selectedStudy) setSelectedStudy(o.items[0]);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to load optimization workspace.");
    }
  }, [archId, projectId, scenId, selectedStudy]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleRun(e: FormEvent) {
    e.preventDefault();
    if (!projectId || !archId || !scenId) return;
    setRunning(true);
    setError(null);
    setStatusMsg(null);
    try {
      const res = await api.runOptimization(projectId, {
        architectureVersionId: archId,
        scenarioVersionId: scenId,
        maxMonthlyCost: maxBudget ? Number(maxBudget) : null,
        maxP95LatencyS: maxP95Ms ? Number(maxP95Ms) / 1000 : null,
        minThroughputRps: minTput ? Number(minTput) : null,
        minSuccessRate: minSuccessPct ? Number(minSuccessPct) / 100 : null,
        screeningSeeds: 3,
        validationSeeds: 20,
        maxCandidates: 16,
      });
      setStudies((prev) => [res, ...prev]);
      setSelectedStudy(res);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Optimization failed.");
    } finally {
      setRunning(false);
    }
  }

  async function handleSaveRecommended() {
    if (!projectId || !selectedStudy) return;
    setSaving(true);
    setError(null);
    try {
      const saved = await api.saveOptimizedVersion(projectId, selectedStudy.id);
      setStatusMsg(`Saved new version v${saved.version} (baseline preserved)`);
      setTimeout(() => navigate(`/projects/${projectId}/designer`), 800);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to save version.");
    } finally {
      setSaving(false);
    }
  }

  const paretoPoints = (selectedStudy?.candidates ?? [])
    .filter((c) => c.mean_p95_latency_s !== null)
    .map((c) => ({
      name: c.label,
      cost: c.monthly_cost,
      p95Ms: Number(((c.mean_p95_latency_s ?? 0) * 1000).toFixed(1)),
      feasible: c.feasible_screening,
    }));

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between border-b border-[#2A3240] pb-4">
        <div>
          <Link
            to={`/projects/${projectId}`}
            className="inline-flex items-center gap-1.5 text-xs text-[#8B95A7] hover:text-[#F1F5F9]"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back to {project?.name ?? "Project"}
          </Link>
          <h1 className="text-lg font-semibold tracking-tight text-[#F1F5F9] mt-1">
            Constraint-Aware Architecture Optimization
          </h1>
          <p className="text-xs text-[#8B95A7]">
            3-seed SimPy screening followed by 20-seed independent validation of baseline vs. finalist.
          </p>
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded border border-[#F87171]/40 bg-[#F87171]/10 p-3 text-xs text-[#F87171]">
          {error}
        </div>
      )}
      {statusMsg && (
        <div className="rounded border border-[#34D399]/40 bg-[#34D399]/10 p-3 text-xs text-[#34D399]">
          {statusMsg}
        </div>
      )}

      <section className="rounded border border-[#2A3240] bg-[#141923] p-4 space-y-4">
        <div className="flex items-center gap-2">
          <SlidersHorizontal className="h-4 w-4 text-[#66E3C4]" strokeWidth={1.5} />
          <h2 className="text-xs font-medium text-[#F1F5F9]">Optimization Constraints</h2>
        </div>

        <form onSubmit={handleRun} className="grid gap-3 sm:grid-cols-6 items-end">
          <div>
            <label className="block text-[11px] text-[#8B95A7] mb-1">Architecture</label>
            <select
              value={archId}
              onChange={(e) => setArchId(e.target.value)}
              className="w-full rounded border border-[#2A3240] bg-[#090B10] px-2 py-1.5 font-mono text-xs text-[#F1F5F9]"
            >
              {architectures.map((a) => (
                <option key={a.id} value={a.id}>
                  v{a.version} · {a.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] text-[#8B95A7] mb-1">Scenario</label>
            <select
              value={scenId}
              onChange={(e) => setScenId(e.target.value)}
              className="w-full rounded border border-[#2A3240] bg-[#090B10] px-2 py-1.5 font-mono text-xs text-[#F1F5F9]"
            >
              {scenarios.map((s) => (
                <option key={s.id} value={s.id}>
                  v{s.version} · {s.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] text-[#8B95A7] mb-1">Max Cost ($/mo)</label>
            <input
              type="number"
              value={maxBudget}
              onChange={(e) => setMaxBudget(e.target.value)}
              className="w-full rounded border border-[#2A3240] bg-[#090B10] px-2 py-1.5 font-mono text-xs text-[#F1F5F9]"
            />
          </div>
          <div>
            <label className="block text-[11px] text-[#8B95A7] mb-1">Max P95 (ms)</label>
            <input
              type="number"
              value={maxP95Ms}
              onChange={(e) => setMaxP95Ms(e.target.value)}
              className="w-full rounded border border-[#2A3240] bg-[#090B10] px-2 py-1.5 font-mono text-xs text-[#F1F5F9]"
            />
          </div>
          <div>
            <label className="block text-[11px] text-[#8B95A7] mb-1">Min Tput / Succ%</label>
            <div className="flex gap-1">
              <input
                type="number"
                step="0.5"
                value={minTput}
                onChange={(e) => setMinTput(e.target.value)}
                className="w-1/2 rounded border border-[#2A3240] bg-[#090B10] px-1.5 py-1.5 font-mono text-xs text-[#F1F5F9]"
              />
              <input
                type="number"
                max="100"
                value={minSuccessPct}
                onChange={(e) => setMinSuccessPct(e.target.value)}
                className="w-1/2 rounded border border-[#2A3240] bg-[#090B10] px-1.5 py-1.5 font-mono text-xs text-[#F1F5F9]"
              />
            </div>
          </div>
          <button
            type="submit"
            disabled={running || !archId || !scenId}
            className="inline-flex items-center justify-center gap-1.5 rounded bg-[#66E3C4] px-3 py-1.5 text-xs font-medium text-[#090B10] hover:bg-[#52D1B2] disabled:opacity-40"
          >
            <Play className="h-3.5 w-3.5" />
            {running ? "Validating (3+20 seeds)..." : "Run Optimization"}
          </button>
        </form>
      </section>

      {selectedStudy && (
        <div className="space-y-4">
          <div className="rounded border border-[#2A3240] bg-[#141923] p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <CheckCircle2
                  className={`h-4 w-4 ${
                    selectedStudy.status === "validated_recommendation"
                      ? "text-[#34D399]"
                      : "text-[#FBBF24]"
                  }`}
                />
                <span className="font-mono text-xs uppercase text-[#F1F5F9]">
                  {selectedStudy.status.replaceAll("_", " ")}
                </span>
              </div>
              <p className="text-xs text-[#8B95A7]">{selectedStudy.rationale}</p>
              <p className="text-[11px] text-[#8B95A7] italic">{selectedStudy.limitations}</p>
            </div>
            {selectedStudy.status === "validated_recommendation" && (
              <button
                type="button"
                onClick={handleSaveRecommended}
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded border border-[#66E3C4] bg-[#66E3C4]/10 px-3 py-1.5 text-xs font-medium text-[#66E3C4] hover:bg-[#66E3C4]/20"
              >
                <Save className="h-3.5 w-3.5" />
                {saving ? "Saving..." : "Save as New Version"}
              </button>
            )}
          </div>

          {selectedStudy.baseline_validation && selectedStudy.recommended_validation && (
            <div className="grid sm:grid-cols-2 gap-4 font-mono text-xs tabular-nums">
              <div className="rounded border border-[#2A3240] bg-[#141923] p-4 space-y-1">
                <div className="text-[#8B95A7] text-[11px]">Baseline (20 Fresh Seeds)</div>
                <div>Cost: ${selectedStudy.baseline_validation.monthly_cost}/mo</div>
                <div>
                  P95 Latency:{" "}
                  {selectedStudy.baseline_validation.p95_latency_s.mean !== null
                    ? `${(selectedStudy.baseline_validation.p95_latency_s.mean * 1000).toFixed(1)} ms`
                    : "N/A"}
                </div>
                <div>
                  Success Rate:{" "}
                  {selectedStudy.baseline_validation.success_rate.mean !== null
                    ? `${(selectedStudy.baseline_validation.success_rate.mean * 100).toFixed(1)}%`
                    : "N/A"}
                </div>
              </div>
              <div className="rounded border border-[#66E3C4]/40 bg-[#141923] p-4 space-y-1">
                <div className="text-[#66E3C4] text-[11px]">Recommended (20 Fresh Seeds)</div>
                <div>Cost: ${selectedStudy.recommended_validation.monthly_cost}/mo</div>
                <div>
                  P95 Latency:{" "}
                  {selectedStudy.recommended_validation.p95_latency_s.mean !== null
                    ? `${(selectedStudy.recommended_validation.p95_latency_s.mean * 1000).toFixed(1)} ms`
                    : "N/A"}
                </div>
                <div>
                  Success Rate:{" "}
                  {selectedStudy.recommended_validation.success_rate.mean !== null
                    ? `${(selectedStudy.recommended_validation.success_rate.mean * 100).toFixed(1)}%`
                    : "N/A"}
                </div>
              </div>
            </div>
          )}

          <div className="grid gap-4 lg:grid-cols-2">
            <div className="overflow-x-auto rounded border border-[#2A3240] bg-[#141923]">
              <table className="w-full text-left font-mono text-xs tabular-nums">
                <thead className="border-b border-[#2A3240] bg-[#090B10] text-[#8B95A7]">
                  <tr>
                    <th className="px-3 py-2 font-medium">Candidate</th>
                    <th className="px-3 py-2 font-medium">Cost/mo</th>
                    <th className="px-3 py-2 font-medium">P95 ms</th>
                    <th className="px-3 py-2 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#2A3240] text-[#F1F5F9]">
                  {selectedStudy.candidates.map((c) => (
                    <tr key={c.candidate_id} className={c.is_selected ? "bg-[#66E3C4]/10" : ""}>
                      <td className="px-3 py-1.5">
                        {c.label} {c.is_selected && <span className="text-[#66E3C4]">(Selected)</span>}
                      </td>
                      <td className="px-3 py-1.5">${c.monthly_cost.toFixed(2)}</td>
                      <td className="px-3 py-1.5">
                        {c.mean_p95_latency_s !== null ? `${(c.mean_p95_latency_s * 1000).toFixed(1)}` : "N/A"}
                      </td>
                      <td className="px-3 py-1.5">
                        <span className={c.feasible_screening ? "text-[#34D399]" : "text-[#8B95A7]"}>
                          {c.feasible_screening ? "Feasible" : "Infeasible"}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="rounded border border-[#2A3240] bg-[#141923] p-4">
              <h3 className="text-xs font-medium text-[#F1F5F9] mb-2">
                Cost vs. P95 Latency Pareto Tradeoff
              </h3>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <ScatterChart>
                    <CartesianGrid stroke="#2A3240" strokeDasharray="3 3" />
                    <XAxis type="number" dataKey="cost" name="Monthly Cost ($)" stroke="#8B95A7" fontSize={11} />
                    <YAxis type="number" dataKey="p95Ms" name="P95 Latency (ms)" stroke="#8B95A7" fontSize={11} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: "#090B10",
                        borderColor: "#2A3240",
                        fontSize: "12px",
                        color: "#F1F5F9",
                      }}
                    />
                    <Scatter data={paretoPoints} fill="#66E3C4" isAnimationActive={false} />
                  </ScatterChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        </div>
      )}

      {studies.length > 1 && (
        <div className="text-xs text-[#8B95A7] font-mono">
          {studies.length} optimization studies persisted in MongoDB.
        </div>
      )}
    </div>
  );
}
