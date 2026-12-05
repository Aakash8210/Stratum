import { api } from "../../api/client";
import type { ArchitectureVersion, ExperimentDetail, ScenarioVersion } from "../../api/types";
export interface PendingSimulation { architectureId?: string; baselineId?: string; scenarioId?: string; key?: string }
export async function resimulate(projectId: string, architecture: ArchitectureVersion, scenario: ScenarioVersion, baseline: ExperimentDetail, pending: PendingSimulation) {
  if (pending.architectureId !== architecture.id || pending.baselineId !== baseline.experiment.id) {
    pending.architectureId = architecture.id;
    pending.baselineId = baseline.experiment.id;
    pending.scenarioId = undefined;
    pending.key = crypto.randomUUID();
  }
  if (!pending.scenarioId) {
    // Scenarios are bound to immutable versions: clone settings only when that binding changes.
    const saved = scenario.architectureVersionId === architecture.id ? scenario : await api.createScenario(projectId, {
      architectureVersionId: architecture.id, name: `Baseline settings · v${architecture.version}`,
      durationS: scenario.durationS, warmupS: scenario.warmupS ?? 0, drainS: scenario.drainS ?? 0,
      seed: scenario.seed, rateRpsOverride: scenario.rateRpsOverride,
      requestTimeoutSOverride: scenario.requestTimeoutSOverride, failureEvents: scenario.failureEvents ?? [],
    });
    pending.scenarioId = saved.id;
  }
  return api.submitExperiment(projectId, {
    architectureVersionId: architecture.id, scenarioVersionId: pending.scenarioId,
    replications: baseline.experiment.replications ?? 1,
    pricingCatalogId: baseline.result?.cost_estimate?.catalog_id,
    idempotencyKey: pending.key,
  });
}
