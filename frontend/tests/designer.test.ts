import { describe, expect, it } from "vitest";
import {
  ALLOWED_TARGETS,
  COMPONENT_CATALOG,
  makeFullCloudTemplate,
  makeVerticalSliceTemplate,
  stripInternalConfig,
  validateDesignerGraph,
} from "../src/features/designer/catalog";
import {
  ANALYTICS_HELP,
  COMPONENT_HELP,
  DESIGNER_CONCEPTS_HELP,
} from "../src/features/help/helpRegistry";

describe("Architecture Designer Catalog & Validation", () => {
  it("exposes all 7 required infrastructure components", () => {
    const types = COMPONENT_CATALOG.map((c) => c.type);
    expect(types).toEqual([
      "traffic_source",
      "load_balancer",
      "app_server",
      "database",
      "cache",
      "message_queue",
      "background_worker",
    ]);
  });

  it("marks vertical slice template as executable", () => {
    const { nodes, edges } = makeVerticalSliceTemplate();
    const res = validateDesignerGraph(nodes, edges);
    expect(res.isDesignValid).toBe(true);
    expect(res.isExecutableSlice).toBe(true);
    expect(res.issues).toHaveLength(0);
  });

  it("marks 7-component cloud template as executable in Phase 5", () => {
    const { nodes, edges } = makeFullCloudTemplate();
    const res = validateDesignerGraph(nodes, edges);
    expect(res.isDesignValid).toBe(true);
    expect(res.isExecutableSlice).toBe(true);
    expect(res.issues).toHaveLength(0);
  });

  it("detects disconnected nodes as validation errors", () => {
    const { nodes } = makeVerticalSliceTemplate();
    const res = validateDesignerGraph(nodes, []);
    expect(res.isDesignValid).toBe(false);
    expect(res.issues.filter((i) => i.severity === "error")).toHaveLength(3);
  });

  it("rejects out-of-range numeric values and __invalidFields markers", () => {
    const { nodes, edges } = makeVerticalSliceTemplate();
    const patched = nodes.map((n) =>
      n.data.componentType === "traffic_source"
        ? {
            ...n,
            data: {
              ...n.data,
              config: { ...n.data.config, rate_rps: 0, __invalidFields: { rate_rps: "Must be > 0." } },
            },
          }
        : n
    );
    const res = validateDesignerGraph(patched, edges);
    expect(res.isDesignValid).toBe(false);
    expect(res.issues.some((i) => i.message.includes("rate_rps"))).toBe(true);
    expect(res.issues.some((i) => i.message.includes("Must be > 0"))).toBe(true);
  });

  it("enforces app_server single synchronous downstream edge rule", () => {
    const { nodes, edges } = makeVerticalSliceTemplate();
    const extraDb = {
      id: "db-2",
      type: "infraNode" as const,
      position: { x: 400, y: 200 },
      data: {
        label: "Secondary DB",
        componentType: "database" as const,
        config: { capacity: 4, queue_capacity: 50, service_time_s: 0.05 },
      },
    };
    const extraEdge = {
      id: "e-app-db2",
      source: "app-1",
      target: "db-2",
      data: { kind: "sync" as const },
    };
    const res = validateDesignerGraph([...nodes, extraDb], [...edges, extraEdge]);
    expect(res.isDesignValid).toBe(false);
    expect(res.issues.some((i) => i.message.includes("at most 1 synchronous"))).toBe(true);
  });

  it("strips internal __invalidFields before API serialization", () => {
    const cleaned = stripInternalConfig({
      rate_rps: 25,
      __invalidFields: ["rate_rps"],
    });
    expect(cleaned).toEqual({ rate_rps: 25 });
    expect("__invalidFields" in cleaned).toBe(false);
  });

  it("provides centralized help coverage for all 7 components and key analytics", () => {
    for (const item of COMPONENT_CATALOG) {
      const help = COMPONENT_HELP[item.type];
      expect(help).toBeDefined();
      expect(help.title.length).toBeGreaterThan(0);
      expect(help.allowedTargets).toEqual(
        ALLOWED_TARGETS[item.type].map((t) => t)
      );
      for (const key of Object.keys(item.defaultConfig)) {
        expect(help.fields[key]).toBeDefined();
      }
    }
    expect(Object.keys(DESIGNER_CONCEPTS_HELP).length).toBeGreaterThanOrEqual(3);
    expect(Object.keys(ANALYTICS_HELP).length).toBeGreaterThanOrEqual(6);
  });
});
