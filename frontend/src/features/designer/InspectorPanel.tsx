import { useEffect, useState } from "react";
import { Copy, Trash2, X } from "lucide-react";
import { InfoPopover } from "../../components/InfoPopover";
import { COMPONENT_HELP, type FieldHelpSpec } from "../help/helpRegistry";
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

interface NumericFieldRule {
  integer?: boolean;
  min?: number;
  exclusiveMin?: number;
  max?: number;
  step?: string;
}

export function validateNumericField(raw: string, rule: NumericFieldRule): {
  valid: boolean;
  value?: number;
  error?: string;
} {
  const trimmed = raw.trim();
  if (trimmed === "") {
    return { valid: false, error: "Value is required." };
  }
  const num = Number(trimmed);
  if (!Number.isFinite(num)) {
    return { valid: false, error: "Enter a valid number." };
  }
  if (rule.integer && !Number.isInteger(num)) {
    return { valid: false, error: "Must be a whole integer." };
  }
  if (rule.exclusiveMin !== undefined && !(num > rule.exclusiveMin)) {
    return { valid: false, error: `Must be > ${rule.exclusiveMin}.` };
  }
  if (rule.min !== undefined && num < rule.min) {
    return { valid: false, error: `Must be >= ${rule.min}.` };
  }
  if (rule.max !== undefined && num > rule.max) {
    return { valid: false, error: `Must be <= ${rule.max}.` };
  }
  return { valid: true, value: num };
}

function FieldHelpBadge({ spec }: { spec?: FieldHelpSpec }) {
  if (!spec) return null;
  return (
    <InfoPopover label={`Help for ${spec.label}`} title={`${spec.label} (${spec.units})`}>
      <p>{spec.meaning}</p>
      <p className="text-[#8B95A7]">
        <strong className="text-[#F1F5F9]">Range:</strong> {spec.validRange}
      </p>
      <p className="text-[#8B95A7]">
        <strong className="text-[#F1F5F9]">Example:</strong> {spec.example}
      </p>
      <p className="text-[#8B95A7]">
        <strong className="text-[#66E3C4]">↑ Increase:</strong> {spec.whenIncreased}
      </p>
      <p className="text-[#8B95A7]">
        <strong className="text-[#FBBF24]">↓ Decrease:</strong> {spec.whenDecreased}
      </p>
      <p className="text-[#8B95A7]">
        <strong className="text-[#F1F5F9]">Trade-off:</strong> {spec.tradeOffs}
      </p>
    </InfoPopover>
  );
}

interface NumericConfigFieldProps {
  id: string;
  nodeId: string;
  fieldKey: string;
  label: string;
  configValue: unknown;
  fallback: number;
  rule: NumericFieldRule;
  help?: FieldHelpSpec;
  onCommit: (key: string, val: number | null, errorMsg: string | null) => void;
}

function NumericConfigField({
  id,
  nodeId,
  fieldKey,
  label,
  configValue,
  fallback,
  rule,
  help,
  onCommit,
}: NumericConfigFieldProps) {
  const externalStr = String(configValue ?? fallback);
  const [raw, setRaw] = useState(externalStr);
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) {
      setRaw(String(configValue ?? fallback));
    }
  }, [nodeId, configValue, fallback, focused]);

  const check = validateNumericField(raw, rule);

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-1.5">
        <label htmlFor={id} className="block text-xs text-[#8B95A7]">
          {label}
        </label>
        <FieldHelpBadge spec={help} />
      </div>
      <input
        id={id}
        type="text"
        inputMode={rule.integer ? "numeric" : "decimal"}
        value={raw}
        aria-invalid={!check.valid}
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false);
          if (check.valid && check.value !== undefined) {
            setRaw(String(check.value));
          }
        }}
        onChange={(e) => {
          const next = e.target.value;
          setRaw(next);
          const res = validateNumericField(next, rule);
          onCommit(fieldKey, res.valid ? res.value ?? null : null, res.error ?? null);
        }}
        className={`w-full rounded border bg-[#090B10] px-2.5 py-1.5 font-mono text-xs text-[#F1F5F9] focus:outline-none ${
          check.valid
            ? "border-[#2A3240] focus:border-[#66E3C4]"
            : "border-[#F87171] focus:border-[#F87171]"
        }`}
      />
      {!check.valid && check.error && (
        <p role="alert" className="text-[11px] text-[#F87171]">
          {check.error}
        </p>
      )}
    </div>
  );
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
            <p className="text-[11px] text-[#8B95A7]">
              {kind === "sync"
                ? "Caller holds its slot while waiting for the downstream target."
                : "Caller enqueues work onto a Message Queue without waiting for completion."}
            </p>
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
  const helpSpec = COMPONENT_HELP[node.data.componentType];
  const cfg = node.data.config;

  const handleFieldCommit = (key: string, val: number | null, errorMsg: string | null) => {
    const prevInvalid = { ...((cfg.__invalidFields ?? {}) as Record<string, string>) };
    if (errorMsg) {
      prevInvalid[key] = errorMsg;
      onUpdateNode(node.id, {
        config: { ...cfg, __invalidFields: prevInvalid },
      });
    } else if (val !== null) {
      delete prevInvalid[key];
      const nextCfg: Record<string, unknown> = { ...cfg, [key]: val };
      if (Object.keys(prevInvalid).length > 0) {
        nextCfg.__invalidFields = prevInvalid;
      } else {
        delete nextCfg.__invalidFields;
      }
      onUpdateNode(node.id, { config: nextCfg });
    }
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
        {helpSpec && <p className="text-[11px] text-[#8B95A7] leading-relaxed">{helpSpec.summary}</p>}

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
          <>
            <NumericConfigField
              id="cfg-rate"
              nodeId={node.id}
              fieldKey="rate_rps"
              label="Arrival Rate (req/s)"
              configValue={cfg.rate_rps}
              fallback={2}
              rule={{ exclusiveMin: 0 }}
              help={helpSpec.fields.rate_rps}
              onCommit={handleFieldCommit}
            />
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label htmlFor="cfg-src-dist" className="block text-xs text-[#8B95A7]">
                  Arrival Distribution
                </label>
                <FieldHelpBadge spec={helpSpec.fields.distribution} />
              </div>
              <select
                id="cfg-src-dist"
                value={String(cfg.distribution ?? "constant")}
                onChange={(e) =>
                  onUpdateNode(node.id, { config: { ...cfg, distribution: e.target.value } })
                }
                className="w-full rounded border border-[#2A3240] bg-[#090B10] px-2.5 py-1.5 text-xs text-[#F1F5F9] focus:border-[#66E3C4] focus:outline-none"
              >
                <option value="constant">Constant</option>
                <option value="poisson">Poisson</option>
              </select>
            </div>
          </>
        )}

        {(node.data.componentType === "app_server" || node.data.componentType === "database") && (
          <>
            <NumericConfigField
              id="cfg-cap"
              nodeId={node.id}
              fieldKey="capacity"
              label="Concurrency Capacity (slots)"
              configValue={cfg.capacity}
              fallback={1}
              rule={{ integer: true, min: 1 }}
              help={helpSpec.fields.capacity}
              onCommit={handleFieldCommit}
            />
            <NumericConfigField
              id="cfg-qcap"
              nodeId={node.id}
              fieldKey="queue_capacity"
              label="Queue Capacity (requests)"
              configValue={cfg.queue_capacity}
              fallback={5}
              rule={{ integer: true, min: 0 }}
              help={helpSpec.fields.queue_capacity}
              onCommit={handleFieldCommit}
            />
            <NumericConfigField
              id="cfg-svc"
              nodeId={node.id}
              fieldKey="service_time_s"
              label="Local Service Time (seconds)"
              configValue={cfg.service_time_s}
              fallback={0.1}
              rule={{ min: 0 }}
              help={helpSpec.fields.service_time_s}
              onCommit={handleFieldCommit}
            />
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label htmlFor="cfg-svc-dist" className="block text-xs text-[#8B95A7]">
                  Service Distribution
                </label>
                <FieldHelpBadge spec={helpSpec.fields.distribution} />
              </div>
              <select
                id="cfg-svc-dist"
                value={String(cfg.distribution ?? "fixed")}
                onChange={(e) =>
                  onUpdateNode(node.id, { config: { ...cfg, distribution: e.target.value } })
                }
                className="w-full rounded border border-[#2A3240] bg-[#090B10] px-2.5 py-1.5 text-xs text-[#F1F5F9] focus:border-[#66E3C4] focus:outline-none"
              >
                <option value="fixed">Fixed</option>
                <option value="exponential">Exponential</option>
              </select>
            </div>
          </>
        )}

        {node.data.componentType === "load_balancer" && (
          <>
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label htmlFor="cfg-strategy" className="block text-xs text-[#8B95A7]">
                  Routing Strategy
                </label>
                <FieldHelpBadge spec={helpSpec.fields.strategy} />
              </div>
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
            <NumericConfigField
              id="cfg-lbcap"
              nodeId={node.id}
              fieldKey="capacity"
              label="Ingress Concurrency (slots)"
              configValue={cfg.capacity}
              fallback={100}
              rule={{ integer: true, min: 1 }}
              help={helpSpec.fields.capacity}
              onCommit={handleFieldCommit}
            />
          </>
        )}

        {node.data.componentType === "cache" && (
          <>
            <NumericConfigField
              id="cfg-ccap"
              nodeId={node.id}
              fieldKey="capacity"
              label="Concurrency Capacity (slots)"
              configValue={cfg.capacity}
              fallback={50}
              rule={{ integer: true, min: 1 }}
              help={helpSpec.fields.capacity}
              onCommit={handleFieldCommit}
            />
            <NumericConfigField
              id="cfg-hit"
              nodeId={node.id}
              fieldKey="hit_probability"
              label="Hit Probability (0.0 – 1.0)"
              configValue={cfg.hit_probability}
              fallback={0.8}
              rule={{ min: 0, max: 1 }}
              help={helpSpec.fields.hit_probability}
              onCommit={handleFieldCommit}
            />
            <NumericConfigField
              id="cfg-lookup"
              nodeId={node.id}
              fieldKey="lookup_time_s"
              label="Lookup Time (seconds)"
              configValue={cfg.lookup_time_s}
              fallback={0.005}
              rule={{ min: 0 }}
              help={helpSpec.fields.lookup_time_s}
              onCommit={handleFieldCommit}
            />
          </>
        )}

        {node.data.componentType === "message_queue" && (
          <>
            <NumericConfigField
              id="cfg-mqq"
              nodeId={node.id}
              fieldKey="queue_capacity"
              label="Queue Capacity (jobs)"
              configValue={cfg.queue_capacity}
              fallback={500}
              rule={{ integer: true, min: 1 }}
              help={helpSpec.fields.queue_capacity}
              onCommit={handleFieldCommit}
            />
            <NumericConfigField
              id="cfg-mqd"
              nodeId={node.id}
              fieldKey="enqueue_delay_s"
              label="Enqueue Delay (seconds)"
              configValue={cfg.enqueue_delay_s}
              fallback={0.002}
              rule={{ min: 0 }}
              help={helpSpec.fields.enqueue_delay_s}
              onCommit={handleFieldCommit}
            />
          </>
        )}

        {node.data.componentType === "background_worker" && (
          <>
            <NumericConfigField
              id="cfg-wcap"
              nodeId={node.id}
              fieldKey="capacity"
              label="Worker Concurrency (slots)"
              configValue={cfg.capacity}
              fallback={4}
              rule={{ integer: true, min: 1 }}
              help={helpSpec.fields.capacity}
              onCommit={handleFieldCommit}
            />
            <NumericConfigField
              id="cfg-wsvc"
              nodeId={node.id}
              fieldKey="service_time_s"
              label="Job Service Time (seconds)"
              configValue={cfg.service_time_s}
              fallback={0.25}
              rule={{ min: 0 }}
              help={helpSpec.fields.service_time_s}
              onCommit={handleFieldCommit}
            />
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
