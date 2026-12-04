import { useCallback, useEffect, useState } from "react";
import { Cpu, Database, Play, Sparkles } from "lucide-react";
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
  MLDataset,
  MLModel,
  MLPredictionResponse,
  Project,
} from "../../api/types";

export function MLWorkspacePage() {
  const [datasets, setDatasets] = useState<MLDataset[]>([]);
  const [models, setModels] = useState<MLModel[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState("");
  const [architectures, setArchitectures] = useState<ArchitectureVersion[]>([]);
  const [selectedArchId, setSelectedArchId] = useState("");

  const [numConfigs, setNumConfigs] = useState("30");
  const [reps, setReps] = useState("2");
  const [seed, setSeed] = useState("2026");
  const [generating, setGenerating] = useState(false);
  const [training, setTraining] = useState(false);
  const [predicting, setPredicting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [prediction, setPrediction] = useState<MLPredictionResponse | null>(null);
  const [activeTarget, setActiveTarget] = useState<"throughput_rps" | "mean_latency_s" | "p95_latency_s">("throughput_rps");

  const refresh = useCallback(async () => {
    try {
      const [ds, ms, ps] = await Promise.all([
        api.listMLDatasets(),
        api.listMLModels(),
        api.listProjects(),
      ]);
      setDatasets(ds.items);
      setModels(ms.items);
      setProjects(ps.items);
      if (ps.items.length > 0 && !selectedProjectId) {
        setSelectedProjectId(ps.items[0].id);
      }
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to load ML workspace.");
    }
  }, [selectedProjectId]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  useEffect(() => {
    if (!selectedProjectId) {
      setArchitectures([]);
      return;
    }
    api
      .listArchitectures(selectedProjectId)
      .then((res) => {
        setArchitectures(res.items);
        if (res.items.length > 0) setSelectedArchId(res.items[0].id);
        else setSelectedArchId("");
      })
      .catch(() => setArchitectures([]));
  }, [selectedProjectId]);

  async function handleGenerate() {
    setGenerating(true);
    setError(null);
    try {
      const ds = await api.generateMLDataset({
        numConfigs: Number(numConfigs) || 30,
        replicationsPerConfig: Number(reps) || 2,
        seed: Number(seed) || 2026,
      });
      setDatasets((prev) => [ds, ...prev]);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Dataset generation failed.");
    } finally {
      setGenerating(false);
    }
  }

  async function handleTrain(datasetId: string) {
    setTraining(true);
    setError(null);
    try {
      const m = await api.trainMLModel({ datasetId, seed: Number(seed) || 2026 });
      setModels((prev) => [m, ...prev]);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Model training failed.");
    } finally {
      setTraining(false);
    }
  }

  async function handlePredict() {
    if (!selectedProjectId || !selectedArchId) return;
    setPredicting(true);
    setError(null);
    try {
      const res = await api.predictArchitecture({
        projectId: selectedProjectId,
        architectureVersionId: selectedArchId,
        modelId: models[0]?.id,
      });
      setPrediction(res);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Prediction failed.");
    } finally {
      setPredicting(false);
    }
  }

  const latestModel = models[0];
  const evalData = latestModel?.evaluations?.[activeTarget];
  const scatterData = latestModel?.testScatter?.[activeTarget] ?? [];

  return (
    <div className="space-y-6">
      <div className="border-b border-[#2A3240] pb-4 flex items-baseline justify-between">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-[#F1F5F9]">
            ML Performance Prediction
          </h1>
          <p className="text-xs text-[#8B95A7] mt-0.5">
            Bounded-domain surrogate models trained exclusively on SimPy outputs with group-aware 70/15/15 splits.
          </p>
        </div>
        <span className="font-mono text-[11px] text-[#8B95A7]">
          Domain: Src (Poisson) → LB → App (1–4) → Cache → DB
        </span>
      </div>

      {error && (
        <div role="alert" className="rounded border border-[#F87171]/40 bg-[#F87171]/10 p-3 text-xs text-[#F87171]">
          {error}
        </div>
      )}

      {/* 1. Dataset Generation & Training */}
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded border border-[#2A3240] bg-[#141923] p-4 space-y-4">
          <div className="flex items-center gap-2">
            <Database className="h-4 w-4 text-[#66E3C4]" strokeWidth={1.5} />
            <h2 className="text-xs font-medium text-[#F1F5F9]">1. SimPy Dataset Generation</h2>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] text-[#8B95A7] mb-1">Configs</label>
              <input
                type="number"
                min="10"
                max="100"
                value={numConfigs}
                onChange={(e) => setNumConfigs(e.target.value)}
                className="w-full rounded border border-[#2A3240] bg-[#090B10] px-2.5 py-1.5 font-mono text-xs text-[#F1F5F9]"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#8B95A7] mb-1">Reps / Config</label>
              <input
                type="number"
                min="1"
                max="4"
                value={reps}
                onChange={(e) => setReps(e.target.value)}
                className="w-full rounded border border-[#2A3240] bg-[#090B10] px-2.5 py-1.5 font-mono text-xs text-[#F1F5F9]"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#8B95A7] mb-1">Seed</label>
              <input
                type="number"
                value={seed}
                onChange={(e) => setSeed(e.target.value)}
                className="w-full rounded border border-[#2A3240] bg-[#090B10] px-2.5 py-1.5 font-mono text-xs text-[#F1F5F9]"
              />
            </div>
          </div>
          <button
            type="button"
            onClick={handleGenerate}
            disabled={generating}
            className="inline-flex items-center gap-1.5 rounded bg-[#66E3C4] px-3 py-1.5 text-xs font-medium text-[#090B10] hover:bg-[#52D1B2] disabled:opacity-50"
          >
            <Play className="h-3.5 w-3.5" />
            {generating ? "Generating SimPy Dataset..." : "Generate SimPy Dataset"}
          </button>

          {datasets.length > 0 && (
            <ul className="divide-y divide-[#2A3240] rounded border border-[#2A3240] bg-[#090B10]">
              {datasets.slice(0, 4).map((ds) => (
                <li key={ds.id} className="flex items-center justify-between px-3 py-2 font-mono text-xs">
                  <div>
                    <span className="text-[#F1F5F9]">{ds.rowCount} rows</span>{" "}
                    <span className="text-[#8B95A7]">
                      ({ds.numConfigs}×{ds.replicationsPerConfig}, sha {ds.sha256.slice(0, 6)})
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleTrain(ds.id)}
                    disabled={training}
                    className="rounded border border-[#2A3240] bg-[#141923] px-2.5 py-1 text-[11px] text-[#66E3C4] hover:border-[#66E3C4]"
                  >
                    {training ? "Training..." : "Train Models"}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* 2. Live Architecture Predictor & Eligibility */}
        <section className="rounded border border-[#2A3240] bg-[#141923] p-4 space-y-4">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-[#818CF8]" strokeWidth={1.5} />
            <h2 className="text-xs font-medium text-[#F1F5F9]">
              2. Architecture Prediction &amp; Eligibility
            </h2>
          </div>

          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] text-[#8B95A7] mb-1">Project</label>
              <select
                value={selectedProjectId}
                onChange={(e) => setSelectedProjectId(e.target.value)}
                className="w-full rounded border border-[#2A3240] bg-[#090B10] px-2.5 py-1.5 text-xs text-[#F1F5F9]"
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-[#8B95A7] mb-1">Architecture Version</label>
              <select
                value={selectedArchId}
                onChange={(e) => setSelectedArchId(e.target.value)}
                className="w-full rounded border border-[#2A3240] bg-[#090B10] px-2.5 py-1.5 font-mono text-xs text-[#F1F5F9]"
              >
                {architectures.length === 0 ? (
                  <option value="">No saved versions</option>
                ) : (
                  architectures.map((a) => (
                    <option key={a.id} value={a.id}>
                      v{a.version} · {a.name}
                    </option>
                  ))
                )}
              </select>
            </div>
          </div>

          <button
            type="button"
            onClick={handlePredict}
            disabled={predicting || !selectedArchId || !latestModel}
            className="inline-flex items-center gap-1.5 rounded border border-[#818CF8]/60 bg-[#818CF8]/15 px-3 py-1.5 text-xs font-medium text-[#F1F5F9] hover:bg-[#818CF8]/25 disabled:opacity-40"
          >
            <Cpu className="h-3.5 w-3.5 text-[#818CF8]" />
            {predicting ? "Predicting..." : "Predict Performance"}
          </button>

          {prediction && (
            <div className="rounded border border-[#2A3240] bg-[#090B10] p-3 space-y-2 text-xs">
              {!prediction.eligible ? (
                <div className="space-y-1">
                  <div className="font-mono text-[#FBBF24]">ABSTAINED (Out of Bounded Domain)</div>
                  <ul className="list-disc pl-4 text-[#8B95A7] space-y-0.5">
                    {prediction.reasons.map((r, i) => (
                      <li key={i}>{r}</li>
                    ))}
                  </ul>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="font-mono text-[10px] uppercase text-[#818CF8]">
                    ML Surrogate Estimate (Not Simulated)
                  </div>
                  <div className="grid grid-cols-3 gap-2 font-mono tabular-nums">
                    <div>
                      <span className="text-[#8B95A7] block text-[10px]">Mean Latency</span>
                      <span className="text-[#66E3C4]">
                        {(prediction.predictions!.mean_latency_s * 1000).toFixed(1)} ms
                      </span>
                    </div>
                    <div>
                      <span className="text-[#8B95A7] block text-[10px]">P95 Latency</span>
                      <span className="text-[#818CF8]">
                        {(prediction.predictions!.p95_latency_s * 1000).toFixed(1)} ms
                      </span>
                    </div>
                    <div>
                      <span className="text-[#8B95A7] block text-[10px]">Throughput</span>
                      <span className="text-[#F1F5F9]">
                        {prediction.predictions!.throughput_rps.toFixed(2)} req/s
                      </span>
                    </div>
                  </div>
                </div>
              )}
              <p className="text-[10px] text-[#8B95A7]">{prediction.disclaimer}</p>
            </div>
          )}
        </section>
      </div>

      {/* 3. Model Evaluation & Predicted-vs-Actual Scatter */}
      {latestModel && (
        <section className="rounded border border-[#2A3240] bg-[#141923] p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-xs font-medium text-[#F1F5F9]">
                Model Evaluation (70/15/15 Group-Aware Split: {latestModel.splitCounts.train}/
                {latestModel.splitCounts.validation}/{latestModel.splitCounts.test})
              </h2>
              <p className="font-mono text-[11px] text-[#8B95A7]">
                Artifact sha256 {latestModel.sha256.slice(0, 12)}
              </p>
            </div>
            <div className="flex gap-1 rounded border border-[#2A3240] bg-[#090B10] p-0.5 text-xs">
              {(["throughput_rps", "mean_latency_s", "p95_latency_s"] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setActiveTarget(t)}
                  className={`rounded px-2.5 py-1 font-mono text-[11px] ${
                    activeTarget === t ? "bg-[#1B2230] text-[#66E3C4]" : "text-[#8B95A7]"
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>

          {evalData && (
            <div className="grid gap-4 lg:grid-cols-2">
              <div className="overflow-x-auto rounded border border-[#2A3240]">
                <table className="w-full text-left font-mono text-xs tabular-nums">
                  <thead className="border-b border-[#2A3240] bg-[#090B10] text-[#8B95A7]">
                    <tr>
                      <th className="px-3 py-2 font-medium">Model (Validation)</th>
                      <th className="px-3 py-2 font-medium">MAE</th>
                      <th className="px-3 py-2 font-medium">RMSE</th>
                      <th className="px-3 py-2 font-medium">R²</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#2A3240] text-[#F1F5F9]">
                    {Object.entries(evalData.validation).map(([mName, m]) => (
                      <tr
                        key={mName}
                        className={mName === evalData.selectedModel ? "bg-[#66E3C4]/10" : ""}
                      >
                        <td className="px-3 py-2">
                          {mName}{" "}
                          {mName === evalData.selectedModel && (
                            <span className="text-[10px] text-[#66E3C4]">(Selected)</span>
                          )}
                        </td>
                        <td className="px-3 py-2">{m.mae.toFixed(4)}</td>
                        <td className="px-3 py-2">{m.rmse.toFixed(4)}</td>
                        <td className="px-3 py-2">{m.r2.toFixed(3)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="border-t border-[#2A3240] bg-[#090B10] px-3 py-2 font-mono text-[11px] text-[#8B95A7]">
                  Held-out Test ({evalData.selectedModel}): MAE {evalData.test.mae.toFixed(4)} ·
                  RMSE {evalData.test.rmse.toFixed(4)} · R² {evalData.test.r2.toFixed(3)}
                </div>
              </div>

              <div className="rounded border border-[#2A3240] bg-[#090B10] p-3">
                <div className="text-xs text-[#8B95A7] mb-2">
                  Held-Out Test: Predicted vs. Actual ({activeTarget})
                </div>
                <div className="h-48">
                  <ResponsiveContainer width="100%" height="100%">
                    <ScatterChart>
                      <CartesianGrid stroke="#2A3240" strokeDasharray="3 3" />
                      <XAxis type="number" dataKey="actual" name="Actual" stroke="#8B95A7" fontSize={11} />
                      <YAxis type="number" dataKey="predicted" name="Predicted" stroke="#8B95A7" fontSize={11} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: "#141923",
                          borderColor: "#2A3240",
                          fontSize: "12px",
                          color: "#F1F5F9",
                        }}
                      />
                      <Scatter data={scatterData} fill="#66E3C4" isAnimationActive={false} />
                    </ScatterChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
