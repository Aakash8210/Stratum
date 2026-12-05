import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CostBottleneckPanel } from "../src/features/experiments/CostBottleneckPanel";
import { api } from "../src/api/client";
import type { ArchitectureVersion, BottleneckFinding } from "../src/api/types";

vi.mock("../src/api/client", () => ({
  api: {
    getDraft: vi.fn(),
    saveDraft: vi.fn(),
    createArchitecture: vi.fn(),
  },
}));

const BASE_ARCH: ArchitectureVersion = {
  id: "arch-1",
  projectId: "proj-1",
  version: 1,
  name: "Baseline",
  description: "Baseline architecture",
  createdAt: "2026-12-05T10:00:00Z",
  requestTimeoutS: null,
  schemaVersion: "1.0",
  inputHash: "hash-1",
  nodes: [
    { id: "src-1", type: "traffic_source", rate_rps: 20 },
    { id: "app-1", type: "app_server", capacity: 1, queue_capacity: 5, service_time_s: 0.1 },
    { id: "db-1", type: "database", capacity: 2, queue_capacity: 20, service_time_s: 0.05 },
  ],
  edges: [
    { source: "src-1", target: "app-1", kind: "sync" },
    { source: "app-1", target: "db-1", kind: "sync" },
  ],
};

const FINDINGS: BottleneckFinding[] = [
  {
    component_id: "app-1",
    component_type: "app_server",
    category: "capacity_rejection",
    severity: "critical",
    title: "App server rejected 42% of incoming requests",
    explanation: "Queue capacity and worker concurrency saturated.",
    trigger_reason: "Utilization reached 99% and queue filled to 5.",
    impact: "42 of 100 requests were rejected with 503.",
    validation_step: "Double app server capacity and re-run to watch DB utilization.",
    supporting_metrics: { utilization: 0.99, rejected: 42 },
    recommendations: ["Increase app_server capacity from 1 to 2."],
    limitations: "Single-seed run",
    candidate_changes: [
      {
        priority: 1,
        target_node_id: "app-1",
        parameter: "capacity",
        current_value: 1,
        proposed_value: 2,
        rationale: "Scale app server concurrency",
        expected_effect: "Halves queue wait time and removes rejections.",
        trade_off: "Shifts higher concurrency downstream to Database.",
      },
    ],
  },
];

describe("CostBottleneckPanel Review & Apply Change", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders structured bottleneck evidence and applies patch to new version without mutating original", async () => {
    vi.mocked(api.createArchitecture).mockResolvedValue({
      ...BASE_ARCH,
      id: "arch-2",
      version: 2,
      name: "Baseline — Scale app server concurrency",
    });

    const onAppliedVersion = vi.fn();
    render(
      <MemoryRouter>
        <CostBottleneckPanel
          bottlenecks={FINDINGS}
          projectId="proj-1"
          architecture={BASE_ARCH}
          onAppliedVersion={onAppliedVersion}
        />
      </MemoryRouter>
    );

    expect(screen.getByText(/Utilization reached 99%/i)).toBeInTheDocument();
    expect(screen.getByText(/42 of 100 requests were rejected/i)).toBeInTheDocument();
    expect(screen.getByText(/Shifts higher concurrency downstream to Database/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Review & Apply/i }));
    expect(screen.getByRole("dialog")).toHaveTextContent(/Review Change: app-1\.capacity/i);

    fireEvent.click(screen.getByRole("button", { name: /Save as New Version/i }));

    await waitFor(() => {
      expect(api.createArchitecture).toHaveBeenCalledTimes(1);
    });

    const [, payload] = vi.mocked(api.createArchitecture).mock.calls[0];
    const patchedApp = payload.nodes.find((n) => n.id === "app-1");
    expect(patchedApp?.capacity).toBe(2);
    // Original architecture object must remain unmutated
    expect(BASE_ARCH.nodes[1].capacity).toBe(1);
    expect(onAppliedVersion).toHaveBeenCalledTimes(1);
  });
});

it("saves two selected recommendations together and preserves the baseline", async () => {
  vi.mocked(api.createArchitecture).mockClear();
  const findings = structuredClone(FINDINGS);
  findings[0].candidate_changes!.push({ ...findings[0].candidate_changes![0], parameter: "queue_capacity", current_value: 5, proposed_value: 10, priority: 2 });
  vi.mocked(api.createArchitecture).mockResolvedValue({ ...BASE_ARCH, id: "batch", version: 3 });
  render(<MemoryRouter><CostBottleneckPanel bottlenecks={findings} projectId="proj-1" architecture={BASE_ARCH} /></MemoryRouter>);
  fireEvent.click(screen.getByRole("checkbox", { name: /Select app-1.capacity/i }));
  fireEvent.click(screen.getByRole("checkbox", { name: /Select app-1.queue_capacity/i }));
  fireEvent.click(screen.getByRole("button", { name: /Review selected/i }));
  fireEvent.click(screen.getByRole("button", { name: /Save as New Version/i }));
  await waitFor(() => expect(api.createArchitecture).toHaveBeenCalledTimes(1));
  expect(vi.mocked(api.createArchitecture).mock.lastCall![1].nodes[1]).toMatchObject({ capacity: 2, queue_capacity: 10 });
  expect(BASE_ARCH.nodes[1]).toMatchObject({ capacity: 1, queue_capacity: 5 });
});

it("protects an existing draft instead of overwriting it", async () => {
  vi.mocked(api.getDraft).mockResolvedValue({ draft: { revision: 7 } as any });
  vi.mocked(api.saveDraft).mockClear();
  render(<MemoryRouter><CostBottleneckPanel bottlenecks={FINDINGS} projectId="proj-1" architecture={BASE_ARCH} /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: /Review & Apply/i }));
  fireEvent.click(screen.getByRole("button", { name: /Apply to New Draft/i }));
  expect(await screen.findByRole("alert")).toHaveTextContent(/existing draft/i);
  expect(api.saveDraft).not.toHaveBeenCalled();
});

it("rejects stale candidate values", async () => {
  vi.mocked(api.createArchitecture).mockClear();
  render(<MemoryRouter><CostBottleneckPanel bottlenecks={FINDINGS} projectId="proj-1" architecture={{...BASE_ARCH, nodes: BASE_ARCH.nodes.map(n => n.id === 'app-1' ? {...n, capacity: 8} : n)}} /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: /Review & Apply/i }));
  fireEvent.click(screen.getByRole("button", { name: /Save as New Version/i }));
  expect(await screen.findByRole("alert")).toHaveTextContent(/changed|stale/i);
  expect(api.createArchitecture).not.toHaveBeenCalled();
});

it("retries simulation without saving another version", async () => {
  vi.mocked(api.createArchitecture).mockClear();
  vi.mocked(api.createArchitecture).mockResolvedValue({...BASE_ARCH, id:"new", version:2});
  const onResimulate=vi.fn().mockRejectedValueOnce(new Error('Temporary outage')).mockResolvedValueOnce(undefined);
  render(<MemoryRouter><CostBottleneckPanel bottlenecks={FINDINGS} projectId="proj-1" architecture={BASE_ARCH} onResimulate={onResimulate}/></MemoryRouter>);
  fireEvent.click(screen.getByRole('button',{name:/Review & Apply/i}));
  fireEvent.click(screen.getByRole('button',{name:/Save & Re-simulate/i}));
  expect(await screen.findByRole('alert')).toHaveTextContent('Temporary outage');
  fireEvent.click(screen.getByRole('button',{name:/Retry Re-simulation/i}));
  await waitFor(()=>expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(api.createArchitecture).toHaveBeenCalledTimes(1);
  expect(onResimulate).toHaveBeenCalledTimes(2);
});


it("creates a new draft with a zero-revision guard and preserves request timeout", async () => {
  vi.mocked(api.getDraft).mockResolvedValue({draft:null});
  vi.mocked(api.saveDraft).mockReset().mockResolvedValue({draft:{revision:1} as any});
  render(<MemoryRouter><CostBottleneckPanel bottlenecks={FINDINGS} projectId="proj-1" architecture={{...BASE_ARCH,requestTimeoutS:5}} /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button",{name:/Review & Apply/}));
  fireEvent.click(screen.getByRole("button",{name:/Apply to New Draft/}));
  await waitFor(()=>expect(api.saveDraft).toHaveBeenCalledTimes(1));
  expect(api.saveDraft).toHaveBeenCalledWith("proj-1",expect.objectContaining({expectedRevision:0,baseVersionId:"arch-1",requestTimeoutS:5}));
});
