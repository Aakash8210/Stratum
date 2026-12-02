import { describe, expect, it } from "vitest";
import {
  COMPONENT_CATALOG,
  makeFullCloudTemplate,
  makeVerticalSliceTemplate,
  validateDesignerGraph,
} from "../src/features/designer/catalog";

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
});
