import type { Edge, Node } from "@xyflow/react";

export type ComponentType =
  | "traffic_source"
  | "load_balancer"
  | "app_server"
  | "database"
  | "cache"
  | "message_queue"
  | "background_worker";

export interface ComponentCatalogItem {
  type: ComponentType;
  label: string;
  shortTag: string;
  executableNow: boolean;
  description: string;
  defaultConfig: Record<string, unknown>;
}

export const COMPONENT_CATALOG: ComponentCatalogItem[] = [
  {
    type: "traffic_source",
    label: "Traffic Source",
    shortTag: "SRC",
    executableNow: true,
    description: "Generates incoming request workload (constant, Poisson, or piecewise).",
    defaultConfig: { rate_rps: 2.0, distribution: "constant" },
  },
  {
    type: "load_balancer",
    label: "Load Balancer",
    shortTag: "LB",
    executableNow: true,
    description: "Distributes traffic across downstream application servers.",
    defaultConfig: { strategy: "round_robin", capacity: 100 },
  },
  {
    type: "app_server",
    label: "Application Server",
    shortTag: "APP",
    executableNow: true,
    description: "Processes requests with finite concurrency slots and waiting queue.",
    defaultConfig: { capacity: 1, queue_capacity: 5, service_time_s: 0.1, distribution: "fixed" },
  },
  {
    type: "database",
    label: "Database",
    shortTag: "DB",
    executableNow: true,
    description: "Provider-neutral simulated data store with finite connection pool.",
    defaultConfig: { capacity: 1, queue_capacity: 5, service_time_s: 0.2, distribution: "fixed" },
  },
  {
    type: "cache",
    label: "Cache",
    shortTag: "CACHE",
    executableNow: true,
    description: "In-memory lookup layer with configurable hit probability.",
    defaultConfig: { capacity: 50, queue_capacity: 50, hit_probability: 0.8, lookup_time_s: 0.005 },
  },
  {
    type: "message_queue",
    label: "Message Queue",
    shortTag: "MQ",
    executableNow: true,
    description: "Bounded asynchronous buffer decoupling producers and workers.",
    defaultConfig: { queue_capacity: 500, enqueue_delay_s: 0.002 },
  },
  {
    type: "background_worker",
    label: "Background Worker",
    shortTag: "WRK",
    executableNow: true,
    description: "Consumes asynchronous jobs from a message queue.",
    defaultConfig: { capacity: 4, service_time_s: 0.25, distribution: "fixed" },
  },
];

export interface InfraNodeData extends Record<string, unknown> {
  componentType: ComponentType;
  label: string;
  config: Record<string, unknown>;
}

export type InfraNode = Node<InfraNodeData>;
export type InfraEdge = Edge<{ kind?: "sync" | "async" }>;

export interface ValidationIssue {
  severity: "error" | "warning";
  message: string;
  nodeId?: string;
}

export const ALLOWED_TARGETS: Record<ComponentType, ComponentType[]> = {
  traffic_source: ["load_balancer", "app_server"],
  load_balancer: ["app_server"],
  app_server: ["cache", "database", "message_queue"],
  cache: ["database"],
  message_queue: ["background_worker"],
  background_worker: ["database"],
  database: [],
};

export function stripInternalConfig(config: Record<string, unknown>): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(config)) {
    if (!k.startsWith("__") && v !== undefined && v !== null && v !== "") {
      clean[k] = v;
    }
  }
  return clean;
}

export function validateDesignerGraph(
  nodes: InfraNode[],
  edges: InfraEdge[]
): { issues: ValidationIssue[]; isDesignValid: boolean; isExecutableSlice: boolean } {
  const issues: ValidationIssue[] = [];
  if (nodes.length === 0) {
    issues.push({ severity: "error", message: "Canvas is empty. Add at least one component." });
    return { issues, isDesignValid: false, isExecutableSlice: false };
  }

  const nodeIds = new Set(nodes.map((n) => n.id));
  const connectedIds = new Set<string>();
  for (const e of edges) {
    if (nodeIds.has(e.source) && nodeIds.has(e.target)) {
      connectedIds.add(e.source);
      connectedIds.add(e.target);
    }
  }

  if (nodes.length > 1) {
    for (const n of nodes) {
      if (!connectedIds.has(n.id)) {
        issues.push({
          severity: "error",
          nodeId: n.id,
          message: `${n.data.label} (${n.id}) is disconnected.`,
        });
      }
    }
  }

  for (const n of nodes) {
    const c = n.data.config;
    const invalidMap = (c.__invalidFields ?? {}) as Record<string, string>;
    for (const [fieldKey, msg] of Object.entries(invalidMap)) {
      if (msg) {
        issues.push({ severity: "error", nodeId: n.id, message: `${n.data.label}: ${fieldKey} — ${msg}` });
      }
    }
    if (n.data.componentType === "traffic_source" && !(Number(c.rate_rps) > 0)) {
      issues.push({ severity: "error", nodeId: n.id, message: `${n.data.label}: rate_rps must be > 0.` });
    }
    if (n.data.componentType === "load_balancer" && (!Number.isInteger(Number(c.capacity ?? 100)) || Number(c.capacity ?? 100) < 1)) {
      issues.push({ severity: "error", nodeId: n.id, message: `${n.data.label}: capacity must be an integer >= 1.` });
    }
    if (n.data.componentType === "app_server" || n.data.componentType === "database") {
      if (!Number.isInteger(Number(c.capacity)) || Number(c.capacity) < 1) {
        issues.push({ severity: "error", nodeId: n.id, message: `${n.data.label}: capacity must be an integer >= 1.` });
      }
      if (!Number.isInteger(Number(c.queue_capacity)) || Number(c.queue_capacity) < 0) {
        issues.push({ severity: "error", nodeId: n.id, message: `${n.data.label}: queue_capacity must be an integer >= 0.` });
      }
      if (!Number.isFinite(Number(c.service_time_s)) || Number(c.service_time_s) < 0) {
        issues.push({ severity: "error", nodeId: n.id, message: `${n.data.label}: service_time_s must be >= 0.` });
      }
    }
    if (n.data.componentType === "cache") {
      if (!Number.isInteger(Number(c.capacity ?? 50)) || Number(c.capacity ?? 50) < 1) {
        issues.push({ severity: "error", nodeId: n.id, message: `${n.data.label}: capacity must be an integer >= 1.` });
      }
      const hp = Number(c.hit_probability ?? 0.8);
      if (!Number.isFinite(hp) || hp < 0 || hp > 1) {
        issues.push({ severity: "error", nodeId: n.id, message: `${n.data.label}: hit_probability must be between 0.0 and 1.0.` });
      }
      if (!Number.isFinite(Number(c.lookup_time_s ?? 0.005)) || Number(c.lookup_time_s ?? 0.005) < 0) {
        issues.push({ severity: "error", nodeId: n.id, message: `${n.data.label}: lookup_time_s must be >= 0.` });
      }
    }
    if (n.data.componentType === "message_queue") {
      if (!Number.isInteger(Number(c.queue_capacity ?? 500)) || Number(c.queue_capacity ?? 500) < 1) {
        issues.push({ severity: "error", nodeId: n.id, message: `${n.data.label}: queue_capacity must be an integer >= 1.` });
      }
      if (!Number.isFinite(Number(c.enqueue_delay_s ?? 0.002)) || Number(c.enqueue_delay_s ?? 0.002) < 0) {
        issues.push({ severity: "error", nodeId: n.id, message: `${n.data.label}: enqueue_delay_s must be >= 0.` });
      }
    }
    if (n.data.componentType === "background_worker") {
      if (!Number.isInteger(Number(c.capacity ?? 4)) || Number(c.capacity ?? 4) < 1) {
        issues.push({ severity: "error", nodeId: n.id, message: `${n.data.label}: capacity must be an integer >= 1.` });
      }
      if (!Number.isFinite(Number(c.service_time_s ?? 0.25)) || Number(c.service_time_s ?? 0.25) < 0) {
        issues.push({ severity: "error", nodeId: n.id, message: `${n.data.label}: service_time_s must be >= 0.` });
      }
    }
  }

  const hasError = issues.some((i) => i.severity === "error");
  const srcs = nodes.filter((n) => n.data.componentType === "traffic_source");
  if (srcs.length !== 1) {
    issues.push({
      severity: "error",
      message: "Executable topology requires exactly 1 Traffic Source.",
    });
  }

  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const appSyncOutCounts = new Map<string, number>();
  for (const e of edges) {
    const s = nodeMap.get(e.source);
    const t = nodeMap.get(e.target);
    if (s && t) {
      const allowedTargets = ALLOWED_TARGETS[s.data.componentType] ?? [];
      if (!allowedTargets.includes(t.data.componentType)) {
        issues.push({
          severity: "error",
          nodeId: s.id,
          message: `Unsupported connection: ${s.data.label} -> ${t.data.label}. Allowed targets: ${
            allowedTargets.length ? allowedTargets.join(", ") : "none (terminal tier)"
          }.`,
        });
      }
      if (s.data.componentType === "app_server" && (e.data?.kind ?? "sync") === "sync") {
        appSyncOutCounts.set(s.id, (appSyncOutCounts.get(s.id) ?? 0) + 1);
      }
    }
  }
  for (const [appId, cnt] of appSyncOutCounts.entries()) {
    if (cnt > 1) {
      issues.push({
        severity: "error",
        nodeId: appId,
        message: `App Server ${appId} supports at most 1 synchronous dependency edge (found ${cnt}).`,
      });
    }
  }

  const finalError = hasError || issues.some((i) => i.severity === "error");
  return { issues, isDesignValid: !finalError, isExecutableSlice: !finalError };
}

export function makeVerticalSliceTemplate(): { nodes: InfraNode[]; edges: InfraEdge[] } {
  return {
    nodes: [
      {
        id: "src-1",
        type: "infra",
        position: { x: 80, y: 180 },
        data: { componentType: "traffic_source", label: "Traffic Source", config: { rate_rps: 2.0 } },
      },
      {
        id: "app-1",
        type: "infra",
        position: { x: 360, y: 180 },
        data: {
          componentType: "app_server",
          label: "App Server",
          config: { capacity: 1, queue_capacity: 5, service_time_s: 0.1 },
        },
      },
      {
        id: "db-1",
        type: "infra",
        position: { x: 640, y: 180 },
        data: {
          componentType: "database",
          label: "Database",
          config: { capacity: 1, queue_capacity: 5, service_time_s: 0.2 },
        },
      },
    ],
    edges: [
      { id: "e-1", source: "src-1", target: "app-1", data: { kind: "sync" } },
      { id: "e-2", source: "app-1", target: "db-1", data: { kind: "sync" } },
    ],
  };
}

export function makeFullCloudTemplate(): { nodes: InfraNode[]; edges: InfraEdge[] } {
  return {
    nodes: [
      {
        id: "src-1",
        type: "infra",
        position: { x: 40, y: 180 },
        data: { componentType: "traffic_source", label: "Traffic Source", config: { rate_rps: 50 } },
      },
      {
        id: "lb-1",
        type: "infra",
        position: { x: 270, y: 180 },
        data: {
          componentType: "load_balancer",
          label: "Load Balancer",
          config: { strategy: "round_robin", capacity: 100 },
        },
      },
      {
        id: "app-1",
        type: "infra",
        position: { x: 510, y: 180 },
        data: {
          componentType: "app_server",
          label: "App Server",
          config: { capacity: 8, queue_capacity: 50, service_time_s: 0.04 },
        },
      },
      {
        id: "cache-1",
        type: "infra",
        position: { x: 760, y: 70 },
        data: {
          componentType: "cache",
          label: "Cache",
          config: { capacity: 50, hit_probability: 0.8, lookup_time_s: 0.005 },
        },
      },
      {
        id: "db-1",
        type: "infra",
        position: { x: 760, y: 200 },
        data: {
          componentType: "database",
          label: "Database",
          config: { capacity: 16, queue_capacity: 64, service_time_s: 0.03 },
        },
      },
      {
        id: "mq-1",
        type: "infra",
        position: { x: 510, y: 340 },
        data: {
          componentType: "message_queue",
          label: "Message Queue",
          config: { queue_capacity: 500, enqueue_delay_s: 0.002 },
        },
      },
      {
        id: "wrk-1",
        type: "infra",
        position: { x: 760, y: 340 },
        data: {
          componentType: "background_worker",
          label: "Background Worker",
          config: { capacity: 4, service_time_s: 0.25 },
        },
      },
    ],
    edges: [
      { id: "e-1", source: "src-1", target: "lb-1", data: { kind: "sync" } },
      { id: "e-2", source: "lb-1", target: "app-1", data: { kind: "sync" } },
      { id: "e-3", source: "app-1", target: "cache-1", data: { kind: "sync" } },
      { id: "e-4", source: "cache-1", target: "db-1", data: { kind: "sync" } },
      { id: "e-5", source: "app-1", target: "mq-1", data: { kind: "async" } },
      { id: "e-6", source: "mq-1", target: "wrk-1", data: { kind: "async" } },
      { id: "e-7", source: "wrk-1", target: "db-1", data: { kind: "sync" } },
    ],
  };
}
