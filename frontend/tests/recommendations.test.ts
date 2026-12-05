import { expect, it } from "vitest";
import { applyRecommendations } from "../src/features/experiments/recommendations";
import { resimulate } from "../src/features/experiments/resimulate";
import { api } from "../src/api/client";
import { vi } from "vitest";
vi.mock("../src/api/client", () => ({api: {createScenario: vi.fn(), submitExperiment: vi.fn()}}));
const arch = {id: "a2", nodes: [{id: "app", capacity: 4}], version: 2} as any;
const candidate = {target_node_id: "app", parameter: "capacity", current_value: 4} as any;
it("rejects conflicting and blank edits without mutating nodes", () => {
  expect(() => applyRecommendations(arch, [{candidate, value: "8"}, {candidate, value: "16"}])).toThrow(/Conflicting/);
  expect(() => applyRecommendations(arch, [{candidate, value: " "}])).toThrow(/valid/);
  expect(arch.nodes[0].capacity).toBe(4);
});
it("copies all baseline settings and reuses scenario and submission key after a failed submission", async () => {
  const scenario = {id: "s1", architectureVersionId: "a1", durationS: 20, warmupS: 2, drainS: 3, seed: 42, rateRpsOverride: 500, requestTimeoutSOverride: 4, failureEvents: [{id: "f"}]} as any;
  const baseline = {experiment: {id: "e1", replications: 3}, result: {cost_estimate: {catalog_id: "original-prices"}}} as any;
  vi.mocked(api.createScenario).mockResolvedValue({id: "s2"} as any);
  vi.mocked(api.submitExperiment).mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({experiment: {id: "e2"}} as any);
  const pending = {};
  await expect(resimulate("p", arch, scenario, baseline, pending)).rejects.toThrow("offline");
  await resimulate("p", arch, scenario, baseline, pending);
  expect(api.createScenario).toHaveBeenCalledTimes(1);
  expect(api.createScenario).toHaveBeenCalledWith("p", expect.objectContaining({architectureVersionId:"a2",durationS:20,warmupS:2,drainS:3,seed:42,rateRpsOverride:500,requestTimeoutSOverride:4,failureEvents:[{id:"f"}]}));
  const calls = vi.mocked(api.submitExperiment).mock.calls;
  expect(calls[0][1]).toMatchObject({replications:3,pricingCatalogId:"original-prices",scenarioVersionId:"s2"});
  expect(calls[0][1].idempotencyKey).toBe(calls[1][1].idempotencyKey);
});
