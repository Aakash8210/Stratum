import type { ArchitectureVersion, CandidateChange } from "../../api/types";

export function applyRecommendations(architecture: ArchitectureVersion, changes: { candidate: CandidateChange; value: string }[]) {
  if (!changes.length) throw new Error("Select at least one change.");
  const nodes = architecture.nodes.map(node => ({ ...node }));
  const edits = new Map<string, number>();
  for (const { candidate: c, value } of changes) {
    const node = nodes.find(n => n.id === c.target_node_id);
    const original = architecture.nodes.find(n => n.id === c.target_node_id);
    if (!node || original?.[c.parameter] !== c.current_value) throw new Error(`Stale recommendation: ${c.target_node_id}.${c.parameter} changed. Reload the result.`);
    if (!["capacity", "queue_capacity"].includes(c.parameter)) throw new Error("Unsupported recommendation parameter; use Designer to review it.");
    const parsed = Number(value);
    if (!value.trim() || !Number.isSafeInteger(parsed) || parsed < (c.parameter === "capacity" ? 1 : 0)) throw new Error("Enter a valid whole number within the parameter limits.");
    const key = `${c.target_node_id}.${c.parameter}`;
    if (edits.has(key) && edits.get(key) !== parsed) throw new Error(`Conflicting changes for ${key}. Select only one value.`);
    edits.set(key, parsed);
    node[c.parameter] = parsed;
  }
  if (nodes.every((n, i) => JSON.stringify(n) === JSON.stringify(architecture.nodes[i]))) throw new Error("No changes to save.");
  return nodes;
}
