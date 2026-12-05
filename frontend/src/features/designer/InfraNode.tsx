import { Handle, Position, type NodeProps } from "@xyflow/react";
import { Cog, Database, Layers, Radio, Server, Split, Zap } from "lucide-react";
import { m } from "motion/react";
import { STRATUM_TRANSITIONS } from "../../styles/motion";
import { COMPONENT_CATALOG, type ComponentType, type InfraNode } from "./catalog";

const ICONS: Record<ComponentType, typeof Radio> = {
  traffic_source: Radio,
  load_balancer: Split,
  app_server: Server,
  database: Database,
  cache: Zap,
  message_queue: Layers,
  background_worker: Cog,
};

function summarizeConfig(type: ComponentType, config: Record<string, unknown>): string {
  switch (type) {
    case "traffic_source":
      return `${config.rate_rps ?? 0} rps`;
    case "load_balancer":
      return `${config.strategy ?? "round_robin"}`;
    case "app_server":
    case "database":
      return `cap ${config.capacity ?? 1} · q ${config.queue_capacity ?? 0} · ${config.service_time_s ?? 0}s`;
    case "cache":
      return `hit ${Math.round(Number(config.hit_probability ?? 0.8) * 100)}% · ${config.lookup_time_s ?? 0}s`;
    case "message_queue":
      return `q ${config.queue_capacity ?? 500} · ${config.enqueue_delay_s ?? 0}s`;
    case "background_worker":
      return `cap ${config.capacity ?? 4} · ${config.service_time_s ?? 0}s`;
  }
}

export function InfraNodeCard({ data, selected }: NodeProps<InfraNode>) {
  const meta = COMPONENT_CATALOG.find((c) => c.type === data.componentType);
  const Icon = ICONS[data.componentType] ?? Server;
  const isExecutable = meta?.executableNow ?? false;

  return (
    <m.div
      initial={{ opacity: 0, scale: 0.96 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={STRATUM_TRANSITIONS.micro}
      className={`min-w-[200px] rounded-md border bg-[#141923] transition-colors ${
        selected
          ? "border-[#66E3C4] ring-1 ring-[#66E3C4]/35"
          : "border-[#2A3240] hover:border-[#3D485C]"
      }`}
    >
      <div
        className={`h-0.5 w-full rounded-t-[5px] transition-colors ${
          selected ? "bg-[#66E3C4]" : isExecutable ? "bg-[#66E3C4]/30" : "bg-[#818CF8]/30"
        }`}
      />
      <Handle
        type="target"
        position={Position.Left}
        title="Incoming connection"
        aria-label={`Incoming handle for ${data.label}`}
        className="!h-3 !w-3 !rounded-full !border-2 !border-[#090B10] !bg-[#8B95A7] transition-transform hover:!scale-125 hover:!bg-[#66E3C4]"
      />
      <div className="flex items-center justify-between border-b border-[#2A3240] px-3 py-2">
        <div className="flex items-center gap-2">
          <Icon
            className={`h-4 w-4 ${isExecutable ? "text-[#66E3C4]" : "text-[#818CF8]"}`}
            strokeWidth={1.5}
            aria-hidden="true"
          />
          <span className="text-xs font-medium text-[#F1F5F9]">{data.label}</span>
        </div>
        <span
          className={`rounded px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider ${
            isExecutable
              ? "bg-[#66E3C4]/10 text-[#66E3C4]"
              : "bg-[#818CF8]/10 text-[#818CF8]"
          }`}
        >
          {meta?.shortTag ?? "NODE"}
        </span>
      </div>
      <div className="px-3 py-2 space-y-1">
        <div className="font-mono text-[11px] text-[#8B95A7] tabular-nums">
          {summarizeConfig(data.componentType, data.config)}
        </div>
      </div>
      <Handle
        type="source"
        position={Position.Right}
        title="Outgoing connection (drag to downstream node)"
        aria-label={`Outgoing handle for ${data.label}`}
        className="!h-3 !w-3 !rounded-full !border-2 !border-[#090B10] !bg-[#66E3C4] transition-transform hover:!scale-125"
      />
    </m.div>
  );
}
