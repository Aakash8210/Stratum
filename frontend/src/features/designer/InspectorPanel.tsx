import { Copy, Trash2, X } from "lucide-react";
import { COMPONENT_CATALOG, type InfraEdge, type InfraNode } from "./catalog";

interface InspectorPanelProps {
  selectedNode: InfraNode | null;
  selectedEdge: InfraEdge | null;
  onUpdateNode: (id: string, patch: { label?: string; config?: Record<string, unknown> }) => void;
  onDuplicateNode: (id: string) => void;
  onDeleteNode: (id: string) => void;
  onUpdateEdgeKind: (id: string, kind: "sync" | "async") => void;
  onDeleteEdge: (id: string) => void;
  onClose: () => void;
}

export function InspectorPanel({
  selectedNode,
  selectedEdge,
  onUpdateNode,
  onDuplicateNode,
  onDeleteNode,
  onUpdateEdgeKind,
  onDeleteEdge,
  onClose,
}: InspectorPanelProps) {
  if (!selectedNode && !selectedEdge) {
    return (
      <aside
        aria-label="Configuration inspector"
        className="w-72 shrink-0 border-l border-[#2A3240] bg-[#141923] p-4 flex flex-col justify-center text-center"
      >
        <p className="text-xs font-medium text-[#F1F5F9]">No Selection</p>
        <p className="mt-1 text-xs text-[#8B95A7]">
          Select a node or connection on the canvas to inspect and edit its properties.
        </p>
      </aside>
    );
  }

  if (selectedEdge) {
    const kind = selectedEdge.data?.kind ?? "sync";
    return (
      <aside
        aria-label="Connection inspector"
        className="w-72 shrink-0 border-l border-[#2A3240] bg-[#141923] flex flex-col"
      >
        <div className="flex items-center justify-between border-b border-[#2A3240] px-4 py-3">
          <div>
            <h2 className="text-xs font-semibold text-[#F1F5F9]">Connection</h2>
            <p className="font-mono text-[10px] text-[#8B95A7]">{selectedEdge.id}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close inspector"
            className="rounded p-1 text-[#8B95A7] hover:bg-[#1B2230] hover:text-[#F1F5F9]"
          >
            <X className="h-4 w-4" strokeWidth={1.5} />
          </button>
        </div>
        <div className="p-4 space-y-4">
          <div className="space-y-1.5">
            <label className="block text-xs text-[#8B95A7]">Communication Semantics</label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => onUpdateEdgeKind(selectedEdge.id, "sync")}
                className={`rounded border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  kind === "sync"
                    ? "border-[#66E3C4] bg-[#66E3C4]/10 text-[#66E3C4]"
                    : "border-[#2A3240] bg-[#090B10] text-[#8B95A7]"
                }`}
              >
                Synchronous
              </button>
              <button
                type="button"
                onClick={() => onUpdateEdgeKind(selectedEdge.id, "async")}
                className={`rounded border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  kind === "async"
                    ? "border-[#818CF8] bg-[#818CF8]/10 text-[#818CF8]"
                    : "border-[#2A3240] bg-[#090B10] text-[#8B95A7]"
                }`}
              >
                Asynchronous
              </button>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onDeleteEdge(selectedEdge.id)}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded border border-[#F87171]/40 bg-[#F87171]/10 px-3 py-1.5 text-xs font-medium text-[#F87171] hover:bg-[#F87171]/20"
          >
            <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
            Delete Connection
          </button>
        </div>
      </aside>
    );
  }

  const node = selectedNode!;
  const meta = COMPONENT_CATALOG.find((c) => c.type === node.data.componentType);
  const cfg = node.data.config;

  const setNum = (key: string, val: string) => {
    const parsed = Number(val);
    onUpdateNode(node.id, {
      config: { ...cfg, [key]: Number.isFinite(parsed) ? parsed : 0 },
    });
  };

  return (
    <aside
      aria-label="Node configuration inspector"
      className="w-72 shrink-0 border-l border-[#2A3240] bg-[#141923] flex flex-col overflow-y-auto"
    >
      <div className="flex items-center justify-between border-b border-[#2A3240] px-4 py-3">
        <div>
          <h2 className="text-xs font-semibold text-[#F1F5F9]">{meta?.label ?? "Component"}</h2>
          <p className="font-mono text-[10px] text-[#8B95A7]">{node.id}</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close inspector"
          className="rounded p-1 text-[#8B95A7] hover:bg-[#1B2230] hover:text-[#F1F5F9]"
        >
          <X className="h-4 w-4" strokeWidth={1.5} />
        </button>
      </div>

      <div className="p-4 space-y-4 flex-1">
        <div className="space-y-1">
          <label htmlFor="node-label" className="block text-xs text-[#8B95A7]">
            Display Name
          </label>
          <input
            id="node-label"
            type="text"
            value={node.data.label}
            onChange={(e) => onUpdateNode(node.id, { label: e.target.value })}
            className="w-full rounded border border-[#2A3240] bg-[#090B10] px-2.5 py-1.5 text-xs text-[#F1F5F9] focus:border-[#66E3C4] focus:outline-none"
          />
        </div>

        {node.data.componentType === "traffic_source" && (
          <div className="space-y-1">
            <label htmlFor="cfg-rate" className="block text-xs text-[#8B95A7]">
              Arrival Rate (req/s)
            </label>
            <input
              id="cfg-rate"
              type="number"
              step="0.5"
              min="0.1"
              value={Number(cfg.rate_rps ?? 2)}
              onChange={(e) => setNum("rate_rps", e.target.value)}
              className="w-full rounded border border-[#2A3240] bg-[#090B10] px-2.5 py-1.5 font-mono text-xs text-[#F1F5F9] focus:border-[#66E3C4] focus:outline-none"
            />
          </div>
        )}

        {(node.data.componentType === "app_server" || node.data.componentType === "database") && (
          <>
            <div className="space-y-1">
              <label htmlFor="cfg-cap" className="block text-xs text-[#8B95A7]">
                Concurrency Capacity (slots)
              </label>
              <input
                id="cfg-cap"
                type="number"
                min="1"
                value={Number(cfg.capacity ?? 1)}
                onChange={(e) => setNum("capacity", e.target.value)}
                className="w-full rounded border border-[#2A3240] bg-[#090B10] px-2.5 py-1.5 font-mono text-xs text-[#F1F5F9] focus:border-[#66E3C4] focus:outline-none"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="cfg-qcap" className="block text-xs text-[#8B95A7]">
                Queue Capacity (requests)
              </label>
              <input
                id="cfg-qcap"
                type="number"
                min="0"
                value={Number(cfg.queue_capacity ?? 5)}
                onChange={(e) => setNum("queue_capacity", e.target.value)}
                className="w-full rounded border border-[#2A3240] bg-[#090B10] px-2.5 py-1.5 font-mono text-xs text-[#F1F5F9] focus:border-[#66E3C4] focus:outline-none"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="cfg-svc" className="block text-xs text-[#8B95A7]">
                Local Service Time (seconds)
              </label>
              <input
                id="cfg-svc"
                type="number"
                step="0.01"
                min="0"
                value={Number(cfg.service_time_s ?? 0.1)}
                onChange={(e) => setNum("service_time_s", e.target.value)}
                className="w-full rounded border border-[#2A3240] bg-[#090B10] px-2.5 py-1.5 font-mono text-xs text-[#F1F5F9] focus:border-[#66E3C4] focus:outline-none"
              />
            </div>
          </>
        )}

        {node.data.componentType === "load_balancer" && (
          <div className="space-y-1">
            <label htmlFor="cfg-strategy" className="block text-xs text-[#8B95A7]">
              Routing Strategy
            </label>
            <select
              id="cfg-strategy"
              value={String(cfg.strategy ?? "round_robin")}
              onChange={(e) =>
                onUpdateNode(node.id, { config: { ...cfg, strategy: e.target.value } })
              }
              className="w-full rounded border border-[#2A3240] bg-[#090B10] px-2.5 py-1.5 text-xs text-[#F1F5F9] focus:border-[#66E3C4] focus:outline-none"
            >
              <option value="round_robin">Round Robin</option>
              <option value="weighted_random">Weighted Random</option>
              <option value="least_outstanding">Least Outstanding</option>
            </select>
          </div>
        )}

        {node.data.componentType === "cache" && (
          <>
            <div className="space-y-1">
              <label htmlFor="cfg-hit" className="block text-xs text-[#8B95A7]">
                Hit Probability (0.0 – 1.0)
              </label>
              <input
                id="cfg-hit"
                type="number"
                step="0.05"
                min="0"
                max="1"
                value={Number(cfg.hit_probability ?? 0.8)}
                onChange={(e) => setNum("hit_probability", e.target.value)}
                className="w-full rounded border border-[#2A3240] bg-[#090B10] px-2.5 py-1.5 font-mono text-xs text-[#F1F5F9] focus:border-[#66E3C4] focus:outline-none"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="cfg-lookup" className="block text-xs text-[#8B95A7]">
                Lookup Time (seconds)
              </label>
              <input
                id="cfg-lookup"
                type="number"
                step="0.001"
                min="0"
                value={Number(cfg.lookup_time_s ?? 0.005)}
                onChange={(e) => setNum("lookup_time_s", e.target.value)}
                className="w-full rounded border border-[#2A3240] bg-[#090B10] px-2.5 py-1.5 font-mono text-xs text-[#F1F5F9] focus:border-[#66E3C4] focus:outline-none"
              />
            </div>
          </>
        )}

        {node.data.componentType === "message_queue" && (
          <div className="space-y-1">
            <label htmlFor="cfg-mqq" className="block text-xs text-[#8B95A7]">
              Queue Capacity (jobs)
            </label>
            <input
              id="cfg-mqq"
              type="number"
              min="1"
              value={Number(cfg.queue_capacity ?? 500)}
              onChange={(e) => setNum("queue_capacity", e.target.value)}
              className="w-full rounded border border-[#2A3240] bg-[#090B10] px-2.5 py-1.5 font-mono text-xs text-[#F1F5F9] focus:border-[#66E3C4] focus:outline-none"
            />
          </div>
        )}

        {node.data.componentType === "background_worker" && (
          <>
            <div className="space-y-1">
              <label htmlFor="cfg-wcap" className="block text-xs text-[#8B95A7]">
                Worker Concurrency (slots)
              </label>
              <input
                id="cfg-wcap"
                type="number"
                min="1"
                value={Number(cfg.capacity ?? 4)}
                onChange={(e) => setNum("capacity", e.target.value)}
                className="w-full rounded border border-[#2A3240] bg-[#090B10] px-2.5 py-1.5 font-mono text-xs text-[#F1F5F9] focus:border-[#66E3C4] focus:outline-none"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="cfg-wsvc" className="block text-xs text-[#8B95A7]">
                Job Service Time (seconds)
              </label>
              <input
                id="cfg-wsvc"
                type="number"
                step="0.01"
                min="0"
                value={Number(cfg.service_time_s ?? 0.25)}
                onChange={(e) => setNum("service_time_s", e.target.value)}
                className="w-full rounded border border-[#2A3240] bg-[#090B10] px-2.5 py-1.5 font-mono text-xs text-[#F1F5F9] focus:border-[#66E3C4] focus:outline-none"
              />
            </div>
          </>
        )}
      </div>

      <div className="border-t border-[#2A3240] p-3 flex items-center gap-2">
        <button
          type="button"
          onClick={() => onDuplicateNode(node.id)}
          className="flex-1 inline-flex items-center justify-center gap-1.5 rounded border border-[#2A3240] bg-[#1B2230] px-2.5 py-1.5 text-xs font-medium text-[#F1F5F9] hover:border-[#3B4659]"
        >
          <Copy className="h-3.5 w-3.5" strokeWidth={1.5} />
          Duplicate
        </button>
        <button
          type="button"
          onClick={() => onDeleteNode(node.id)}
          className="flex-1 inline-flex items-center justify-center gap-1.5 rounded border border-[#F87171]/40 bg-[#F87171]/10 px-2.5 py-1.5 text-xs font-medium text-[#F87171] hover:bg-[#F87171]/20"
        >
          <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
          Delete
        </button>
      </div>
    </aside>
  );
}
