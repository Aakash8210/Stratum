import {
  Background,
  BackgroundVariant,
  MarkerType,
  ReactFlow,
  ReactFlowProvider,
  type Edge,
  type Node,
} from "@xyflow/react";
import { Activity, Pause, Play, ShieldAlert } from "lucide-react";
import { m } from "motion/react";
import { useEffect, useMemo, useState } from "react";
import { STRATUM_TRANSITIONS } from "../../styles/motion";
import { InfoPopover } from "../../components/InfoPopover";
import { ANALYTICS_HELP } from "../help/helpRegistry";
import type { ArchitectureVersion, SimulationResultMetrics } from "../../api/types";

interface PlaybackHeatmapCanvasProps {
  architecture: ArchitectureVersion;
  result: SimulationResultMetrics;
}

type XRayMode = "utilization" | "queue" | "latency" | "cost" | "bottlenecks";

function heatColor(ratio: number): string {
  if (ratio >= 0.85) return "#F87171";
  if (ratio >= 0.6) return "#FBBF24";
  return "#66E3C4";
}

export function PlaybackHeatmapCanvas({ architecture, result }: PlaybackHeatmapCanvasProps) {
  const buckets = result.time_series ?? [];
  const [bucketIdx, setBucketIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<0.5 | 1 | 2>(1);
  const [mode, setMode] = useState<XRayMode>("utilization");
  const [liveFlow, setLiveFlow] = useState(true);

  useEffect(() => {
    setBucketIdx(0);
    setPlaying(false);
  }, [result.input_hash]);

  useEffect(() => {
    if (!playing || buckets.length === 0) return;
    const intervalMs = Math.round(800 / speed);
    const id = window.setInterval(() => {
      setBucketIdx((prev) => {
        if (prev + 1 >= buckets.length) {
          setPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [playing, speed, buckets.length]);

  const currentBucket = buckets[bucketIdx];

  const nodes = useMemo<Node[]>(() => {
    const tNow = currentBucket?.bucket_start_s ?? 0;
    const downNodes = new Set(
      (result.outage_events_recorded ?? [])
        .filter((ev) => ev.kind === "component_outage" && tNow >= ev.start_s && tNow < ev.end_s)
        .map((ev) => ev.target_id)
    );

    const bottleneckMap = new Map(
      (result.bottlenecks ?? []).map((b) => [b.component_id, b.severity])
    );
    const costMap = new Map(
      (result.cost_estimate?.components ?? []).map((c) => [c.node_id, c.monthly_estimated_cost])
    );

    return architecture.nodes.map((n, idx) => {
      const id = String(n.id);
      const pos = architecture.positions?.[id] ?? { x: 60 + idx * 210, y: 120 };
      const isDown = downNodes.has(id);
      const util = currentBucket?.component_utilization?.[id] ?? result.components?.[id]?.utilization ?? 0;
      const qLen = currentBucket?.component_queue_length?.[id] ?? 0;
      const bSev = bottleneckMap.get(id);
      const mCost = costMap.get(id);

      let color = heatColor(util);
      let metricLine = `${(util * 100).toFixed(0)}% util`;
      const waitMs = (result.components?.[id]?.mean_queue_wait_s ?? 0) * 1000;
      if (isDown) {
        color = "#F87171";
        metricLine = "OUTAGE (DOWN)";
      } else if (mode === "queue") {
        color = heatColor(Math.min(1, qLen / 10));
        metricLine = `q=${qLen.toFixed(0)}`;
      } else if (mode === "latency") {
        color = heatColor(Math.min(1, waitMs / 150));
        metricLine = `${waitMs.toFixed(1)} ms wait`;
      } else if (mode === "cost") {
        const val = mCost ? Number(mCost) : 0;
        color = val >= 70 ? "#FBBF24" : "#66E3C4";
        metricLine = mCost ? `$${mCost}/mo` : "$0/mo";
      } else if (mode === "bottlenecks") {
        color = bSev === "critical" ? "#F87171" : bSev === "warning" ? "#FBBF24" : "#34D399";
        metricLine = bSev ? bSev.toUpperCase() : "OK";
      }

      return {
        id,
        position: { x: pos.x ?? 60 + idx * 210, y: pos.y ?? 120 },
        data: {
          label: `${String(n.label ?? id)}\n${metricLine}`,
        },
        style: {
          background: isDown ? "#261216" : "#141923",
          color: isDown ? "#F87171" : "#F1F5F9",
          border: `1.5px solid ${color}`,
          borderRadius: "6px",
          fontSize: "11px",
          fontFamily: "var(--font-mono)",
          whiteSpace: "pre-line",
          textAlign: "center",
          padding: "8px 12px",
          minWidth: "140px",
        },
      };
    });
  }, [architecture, currentBucket, mode, result.components, result.outage_events_recorded]);

  const edges = useMemo<Edge[]>(() => {
    const tNow = currentBucket?.bucket_start_s ?? 0;
    const downNodes = new Set(
      (result.outage_events_recorded ?? [])
        .filter((ev) => ev.kind === "component_outage" && tNow >= ev.start_s && tNow < ev.end_s)
        .map((ev) => ev.target_id)
    );
    const degradedEdges = new Set(
      (result.outage_events_recorded ?? [])
        .filter((ev) => ev.kind === "network_degradation" && tNow >= ev.start_s && tNow < ev.end_s)
        .map((ev) => ev.target_id)
    );

    return architecture.edges.map((e) => {
      const edgeId = String(e.id);
      const src = String(e.source);
      const dst = String(e.target);
      const isAsync = e.kind === "async";
      const isOutageEdge = downNodes.has(src) || downNodes.has(dst);
      const isDegraded = degradedEdges.has(edgeId);
      const transfers = currentBucket?.edge_transfers?.[edgeId] ?? 0;
      const strokeColor = isOutageEdge
        ? "#F87171"
        : isDegraded
          ? "#FBBF24"
          : isAsync
            ? "#818CF8"
            : "#66E3C4";
      return {
        id: edgeId,
        source: src,
        target: dst,
        animated: liveFlow && !isOutageEdge && (transfers > 0 || playing),
        label: transfers > 0 ? `${transfers} req/bucket` : isOutageEdge ? "blocked" : undefined,
        labelStyle: { fill: "#94A3B8", fontSize: 10, fontFamily: "var(--font-mono)" },
        labelBgStyle: { fill: "#090B10", fillOpacity: 0.85 },
        style: {
          stroke: strokeColor,
          strokeWidth: transfers > 20 ? 2.5 : 1.5,
          strokeDasharray: isOutageEdge ? "4 4" : isAsync ? "5 4" : undefined,
        },
        markerEnd: {
          type: MarkerType.ArrowClosed,
          color: strokeColor,
        },
      };
    });
  }, [architecture.edges, currentBucket, liveFlow, playing, result.outage_events_recorded]);

  if (buckets.length === 0) return null;

  return (
    <div className="rounded border border-[#2A3240] bg-[#141923] overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#2A3240] px-4 py-2.5">
        <div>
          <div className="flex items-center gap-1.5">
            <h3 className="text-xs font-medium text-[#F1F5F9]">
              Live Infrastructure Topology &amp; X-Ray Replay
            </h3>
            <InfoPopover label="Replay help" title={ANALYTICS_HELP.replay.label} align="left">
              <p>{ANALYTICS_HELP.replay.summary}</p>
              <p className="text-[#8B95A7]">{ANALYTICS_HELP.replay.details}</p>
            </InfoPopover>
          </div>
          <p className="text-[11px] text-[#8B95A7]">
            Aggregated per-bucket simulated traffic counts (req/bucket) &amp; outage playback — not individual packet traces.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setLiveFlow((v) => !v)}
            className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-mono ${
              liveFlow
                ? "border-[#66E3C4]/50 bg-[#1B2230] text-[#66E3C4]"
                : "border-[#2A3240] bg-[#090B10] text-[#8B95A7]"
            }`}
          >
            <Activity className="h-3 w-3" />
            Live Flow {liveFlow ? "On" : "Off"}
          </button>

          <div className="flex items-center gap-1 rounded border border-[#2A3240] bg-[#090B10] p-0.5 text-[11px]">
            {(
              [
                { id: "utilization", label: "Utilization" },
                { id: "queue", label: "Queue" },
                { id: "latency", label: "Latency" },
                { id: "cost", label: "Cost" },
                { id: "bottlenecks", label: "Bottlenecks" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setMode(opt.id)}
                className={`relative rounded px-2 py-0.5 transition-colors ${
                  mode === opt.id ? "text-[#66E3C4]" : "text-[#8B95A7] hover:text-[#F1F5F9]"
                }`}
              >
                {mode === opt.id && (
                  <m.span
                    layoutId="xray-mode-pill"
                    transition={STRATUM_TRANSITIONS.spring}
                    className="absolute inset-0 rounded bg-[#1B2230]"
                    aria-hidden="true"
                  />
                )}
                <span className="relative z-10">{opt.label}</span>
              </button>
            ))}
          </div>

          <div className="hidden sm:flex items-center gap-2 font-mono text-[10px] text-[#8B95A7]">
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-[#66E3C4]" /> &lt;60%
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-[#FBBF24]" /> 60–85%
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-[#F87171]" /> &ge;85%
            </span>
          </div>
        </div>
      </div>

      <div className="h-64 bg-[#090B10]">
        <ReactFlowProvider>
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodesDraggable={false}
            nodesConnectable={false}
            elementsSelectable={false}
            fitView
          >
            <Background variant={BackgroundVariant.Dots} gap={20} size={1} color="#2A3240" />
          </ReactFlow>
        </ReactFlowProvider>
      </div>

      <div className="flex flex-wrap items-center gap-3 border-t border-[#2A3240] px-4 py-2.5">
        <button
          type="button"
          onClick={() => setPlaying((p) => !p)}
          aria-label={playing ? "Pause replay" : "Play replay"}
          className="inline-flex items-center gap-1.5 rounded bg-[#66E3C4] px-2.5 py-1 text-xs font-medium text-[#090B10] hover:bg-[#52D1B2]"
        >
          {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
          {playing ? "Pause" : "Play"}
        </button>

        <select
          aria-label="Playback speed"
          value={speed}
          onChange={(e) => setSpeed(Number(e.target.value) as 0.5 | 1 | 2)}
          className="rounded border border-[#2A3240] bg-[#090B10] px-2 py-1 font-mono text-xs text-[#F1F5F9]"
        >
          <option value={0.5}>0.5x</option>
          <option value={1}>1x</option>
          <option value={2}>2x</option>
        </select>

        <input
          type="range"
          aria-label="Simulation timeline scrubber"
          min={0}
          max={Math.max(0, buckets.length - 1)}
          value={bucketIdx}
          onChange={(e) => {
            setPlaying(false);
            setBucketIdx(Number(e.target.value));
          }}
          className="flex-1 accent-[#66E3C4]"
        />

        {currentBucket && (
          <div className="font-mono text-[11px] text-[#8B95A7] tabular-nums">
            t={currentBucket.bucket_start_s}s · arr {currentBucket.arrivals} · ok{" "}
            {currentBucket.completions} · drop {currentBucket.rejections + currentBucket.timeouts}
          </div>
        )}
      </div>

      {(result.outage_events_recorded ?? []).length > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-t border-[#2A3240] bg-[#090B10] px-4 py-2 text-[11px]">
          <span className="inline-flex items-center gap-1 font-mono text-[#FBBF24]">
            <ShieldAlert className="h-3.5 w-3.5" />
            Chaos Playback:
          </span>
          {(result.outage_events_recorded ?? []).map((ev, i) => {
            const targetIdx = Math.max(
              0,
              buckets.findIndex((b) => b.bucket_start_s >= ev.start_s)
            );
            return (
              <button
                key={`${ev.target_id}-${i}`}
                type="button"
                onClick={() => {
                  setPlaying(false);
                  setBucketIdx(targetIdx);
                }}
                className="rounded border border-[#2A3240] bg-[#141923] px-2 py-0.5 font-mono text-[10px] text-[#F1F5F9] hover:border-[#FBBF24]"
              >
                {ev.kind === "component_outage" ? "OUTAGE" : "DEGRADED"} {ev.target_id} ({ev.start_s}s–{ev.end_s}s)
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
