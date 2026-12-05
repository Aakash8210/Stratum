import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectWorkspacePage } from "../src/features/experiments/ProjectWorkspacePage";
import { api, ApiClientError } from "../src/api/client";
import type { ArchitectureVersion, Experiment, ExperimentDetail, Project } from "../src/api/types";

vi.mock("../src/api/client", () => ({
  ApiClientError: class extends Error {
    status: number;
    code: string;
    constructor(status: number, code: string, message: string) {
      super(message);
      this.status = status;
      this.code = code;
    }
  },
  api: {
    getProject: vi.fn(),
    listArchitectures: vi.fn(),
    listScenarios: vi.fn(),
    listExperiments: vi.fn(),
    getExperiment: vi.fn(),
    getReadiness: vi.fn(),
    submitExperiment: vi.fn(),
    createArchitecture: vi.fn(),
    createScenario: vi.fn(),
    cancelExperiment: vi.fn(),
    getDraft: vi.fn(),
    saveDraft: vi.fn(),
  },
}));

const PROJECT: Project = {
  id: "proj-1",
  name: "Checkout API",
  description: "6-node production topology",
  createdAt: "2026-12-05T10:00:00Z",
  updatedAt: "2026-12-05T10:00:00Z",
};

const ARCH_6NODE: ArchitectureVersion = {
  id: "arch-6",
  projectId: "proj-1",
  version: 1,
  name: "6-Node Cluster",
  description: "6-node cluster",
  createdAt: "2026-12-05T10:00:00Z",
  requestTimeoutS: null,
  schemaVersion: "1.0",
  inputHash: "arch-hash-6",
  nodes: [
    { id: "src-1", type: "traffic_source", rate_rps: 20 },
    { id: "lb-1", type: "load_balancer", capacity: 100, queue_capacity: 50, service_time_s: 0.002 },
    { id: "app-1", type: "app_server", capacity: 4, queue_capacity: 20, service_time_s: 0.05 },
    { id: "app-2", type: "app_server", capacity: 4, queue_capacity: 20, service_time_s: 0.05 },
    { id: "cache-1", type: "cache", capacity: 20, queue_capacity: 50, service_time_s: 0.005, hit_rate: 0.7 },
    { id: "db-1", type: "database", capacity: 4, queue_capacity: 40, service_time_s: 0.04 },
  ],
  edges: [
    { source: "src-1", target: "lb-1", kind: "sync" },
    { source: "lb-1", target: "app-1", kind: "sync" },
    { source: "lb-1", target: "app-2", kind: "sync" },
    { source: "app-1", target: "cache-1", kind: "sync" },
    { source: "app-2", target: "cache-1", kind: "sync" },
    { source: "cache-1", target: "db-1", kind: "sync" },
  ],
};

function makeExp(status: Experiment["status"]): Experiment {
  return {
    id: "exp-1",
    projectId: "proj-1",
    architectureVersionId: "arch-6",
    scenarioVersionId: "scen-1",
    inputHash: "exp-hash-1",
    seed: 42,
    engineVersion: "1.0",
    schemaVersion: "1.0",
    status,
    jobId: "job-1",
    resultId: status === "succeeded" ? "res-1" : null,
    error: null,
    createdAt: "2026-12-05T10:01:00Z",
    updatedAt: "2026-12-05T10:01:05Z",
  };
}

function makeDetail(status: Experiment["status"]): ExperimentDetail {
  return {
    experiment: makeExp(status),
    result:
      status === "succeeded"
        ? {
            engine_version: "1.0",
            seed: 42,
            duration_s: 10,
            input_hash: "exp-hash-1",
            generated: 200,
            successful: 198,
            rejected: 2,
            failed: 0,
            timed_out: 0,
            unfinished: 0,
            throughput_rps: 19.8,
            success_rate: 0.99,
            mean_latency_s: 0.08,
            p50_latency_s: 0.07,
            p95_latency_s: 0.14,
            p99_latency_s: 0.18,
            components: {},
            time_series: [],
            bottlenecks: [],
            cost_estimate: {
              status: "complete",
              currency: "USD",
              catalog_id: "default",
              catalog_version: 1,
              source: "default",
              effective_date: "2026-12-01",
              monthly_hours: "730",
              missing_component_types: [],
              hourly_total_cost: "0.58",
              monthly_estimated_cost: "420.00",
              period_cost: "0.01",
              cost_per_successful_request: "0.0001",
              components: [],
            },
          }
        : null,
  };
}

function renderWorkspace() {
  return render(
    <MemoryRouter initialEntries={["/projects/proj-1"]}>
      <Routes>
        <Route path="/projects/:projectId" element={<ProjectWorkspacePage />} />
      </Routes>
    </MemoryRouter>
  );
}

describe("ProjectWorkspacePage lifecycle polling & custom simulation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.getProject).mockResolvedValue(PROJECT);
    vi.mocked(api.listArchitectures).mockResolvedValue({
      items: [ARCH_6NODE],
      total: 1,
    });
    vi.mocked(api.listScenarios).mockResolvedValue({
      items: [
        {
          id: "scen-1",
          projectId: "proj-1",
          architectureVersionId: "arch-6",
          scenarioId: "sc-1",
          version: 1,
          name: "Baseline 10s",
          durationS: 10,
          warmupS: 1,
          drainS: 1,
          seed: 42,
          rateRpsOverride: null,
          requestTimeoutSOverride: null,
          schemaVersion: "1.0",
          inputHash: "scen-hash-1",
          createdAt: "2026-12-05T10:00:00Z",
        },
      ],
      total: 1,
    });
    vi.mocked(api.getReadiness).mockResolvedValue({
      status: "ok",
      database: "ok",
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("defaults to Custom Architecture mode when saved architecture exists and hides start-worker.sh", async () => {
    vi.mocked(api.listExperiments).mockResolvedValue({
      items: [makeExp("succeeded")],
      total: 1,
    });
    vi.mocked(api.getExperiment).mockResolvedValue(makeDetail("succeeded"));

    renderWorkspace();

    await waitFor(() => {
      expect(screen.getByText(/6-Node Cluster/i)).toBeInTheDocument();
    });
    expect(screen.getByText(/v1 · 6-Node Cluster \(6 nodes, 6 edges\)/i)).toBeInTheDocument();
    expect(screen.queryByText(/start-worker\.sh/i)).not.toBeInTheDocument();
  });

  it("polls queued experiment automatically until succeeded and then stops polling", async () => {
    vi.useFakeTimers();

    vi.mocked(api.listExperiments)
      .mockResolvedValueOnce({ items: [makeExp("queued")], total: 1 })
      .mockResolvedValueOnce({ items: [makeExp("running")], total: 1 })
      .mockResolvedValue({ items: [makeExp("succeeded")], total: 1 });

    vi.mocked(api.getExperiment)
      .mockResolvedValueOnce(makeDetail("queued"))
      .mockResolvedValueOnce(makeDetail("running"))
      .mockResolvedValue(makeDetail("succeeded"));

    renderWorkspace();

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getAllByText(/queued/i).length).toBeGreaterThan(0);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2600);
    });
    expect(screen.getAllByText(/running/i).length).toBeGreaterThan(0);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2600);
    });
    expect(screen.getAllByText(/succeeded/i).length).toBeGreaterThan(0);

    const callsAtTerminal = vi.mocked(api.getExperiment).mock.calls.length;

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10000);
    });
    expect(vi.mocked(api.getExperiment).mock.calls.length).toBe(callsAtTerminal);
  });

  it("backs off gracefully on HTTP 429 during polling without losing state", async () => {
    vi.useFakeTimers();

    vi.mocked(api.listExperiments)
      .mockResolvedValueOnce({
        items: [makeExp("running")],
        total: 1,
      })
      .mockRejectedValueOnce(new ApiClientError(429, "rate_limited", "Too Many Requests"))
      .mockResolvedValue({
        items: [makeExp("succeeded")],
        total: 1,
      });
    vi.mocked(api.getExperiment).mockResolvedValue(makeDetail("running"));

    renderWorkspace();

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2600);
    });

    expect(screen.getByText(/Rate limit reached; retrying status refresh/i)).toBeInTheDocument();
  });

  it("passes an idempotencyKey and prevents duplicate submissions while in flight", async () => {
    let resolveSubmit!: (res: { experiment: Experiment }) => void;
    vi.mocked(api.listExperiments).mockResolvedValue({
      items: [],
      total: 0,
    });
    vi.mocked(api.createScenario).mockResolvedValue({
      id: "scen-new",
      projectId: "proj-1",
      architectureVersionId: "arch-6",
      scenarioId: "sc-new",
      version: 2,
      name: "Custom run",
      durationS: 10,
      warmupS: 1,
      drainS: 1,
      seed: 42,
      rateRpsOverride: null,
      requestTimeoutSOverride: null,
      schemaVersion: "1.0",
      inputHash: "scen-hash-new",
      createdAt: "2026-12-05T10:02:00Z",
    });
    vi.mocked(api.submitExperiment).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSubmit = resolve;
        })
    );
    vi.mocked(api.getExperiment).mockResolvedValue(makeDetail("queued"));

    renderWorkspace();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Run Simulation/i })).toBeInTheDocument();
    });

    const submitBtn = screen.getByRole("button", { name: /Run Simulation/i });
    fireEvent.click(submitBtn);
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(api.submitExperiment).toHaveBeenCalledTimes(1);
    });
    const [, payload] = vi.mocked(api.submitExperiment).mock.calls[0];
    expect(payload.idempotencyKey).toBeTruthy();

    await act(async () => {
      resolveSubmit({ experiment: makeExp("queued") });
    });
  });
  it("re-simulates an existing version using the baseline scenario without creating another version or scenario", async () => {
    vi.mocked(api.listExperiments).mockResolvedValue({items:[makeExp("succeeded")], total:1});
    vi.mocked(api.getExperiment).mockResolvedValue(makeDetail("succeeded"));
    vi.mocked(api.submitExperiment).mockResolvedValue({experiment: {...makeExp("queued"),id:"exp-2"}});
    renderWorkspace();
    fireEvent.click(await screen.findByRole("button", {name: /Re-simulate selected version/i}));
    await waitFor(() => expect(api.submitExperiment).toHaveBeenCalledTimes(1));
    expect(api.submitExperiment).toHaveBeenCalledWith("proj-1", expect.objectContaining({architectureVersionId:"arch-6",scenarioVersionId:"scen-1",replications:1}));
    expect(api.createArchitecture).not.toHaveBeenCalled();
    expect(api.createScenario).not.toHaveBeenCalled();
  });

  it("combines changes, saves once, re-simulates and selects the original baseline", async () => {
    const baseline = makeDetail("succeeded");
    const candidateChange = {priority:1,target_node_id:"app-1",parameter:"capacity",current_value:4,proposed_value:8,rationale:"Test capacity",expected_effect:"Requires simulation",trade_off:"Modeled cost"};
    baseline.result!.bottlenecks = [{component_id:"app-1",component_type:"app_server",category:"capacity_rejection",severity:"critical",title:"Queue saturation",explanation:"Test evidence",supporting_metrics:{rejected:2},recommendations:[],limitations:"Single seed",candidate_changes:[candidateChange,{...candidateChange,priority:2,parameter:"queue_capacity",current_value:20,proposed_value:40}]}];
    let saved: ArchitectureVersion | undefined;
    let completed: ExperimentDetail | undefined;
    const scenarios = await api.listScenarios("proj-1");
    vi.mocked(api.listArchitectures).mockImplementation(async () => ({items:saved ? [saved,ARCH_6NODE] : [ARCH_6NODE],total:saved ? 2 : 1}));
    vi.mocked(api.listExperiments).mockImplementation(async () => ({items:completed ? [completed.experiment,baseline.experiment] : [baseline.experiment],total:completed ? 2 : 1}));
    vi.mocked(api.getExperiment).mockImplementation(async (_,id) => id === "exp-new" ? completed! : baseline);
    vi.mocked(api.createArchitecture).mockImplementation(async (_,payload) => {
      saved = {...ARCH_6NODE,...payload,id:"arch-new",version:2};
      return saved;
    });
    vi.mocked(api.createScenario).mockImplementation(async (_,payload) => {
      const scenario = {...scenarios.items[0],...payload,id:"scen-new"};
      vi.mocked(api.listScenarios).mockResolvedValue({items:[...scenarios.items,scenario],total:2});
      return scenario;
    });
    vi.mocked(api.submitExperiment).mockImplementation(async () => {
      completed = {experiment:{...baseline.experiment,id:"exp-new",architectureVersionId:"arch-new",scenarioVersionId:"scen-new"},result:{...baseline.result!,bottlenecks:[],throughput_rps:20}};
      return {experiment:completed.experiment};
    });
    renderWorkspace();
    fireEvent.click(await screen.findByRole("checkbox",{name:/Select app-1.capacity/}));
    fireEvent.click(screen.getByRole("checkbox",{name:/Select app-1.queue_capacity/}));
    fireEvent.click(screen.getByRole("button",{name:/Review selected/}));
    fireEvent.click(screen.getByRole("button",{name:/Save & Re-simulate/}));
    await waitFor(() => expect(screen.getByRole("combobox",{name:"Compare against baseline"})).toHaveValue("exp-1"));
    expect(screen.getByText(/Comparing candidate exp-new against baseline exp-1/)).toBeInTheDocument();
    expect(api.createArchitecture).toHaveBeenCalledTimes(1);
    expect(api.createScenario).toHaveBeenCalledTimes(1);
    expect(api.submitExperiment).toHaveBeenCalledTimes(1);
    expect(saved!.nodes.find(n=>n.id==="app-1")).toMatchObject({capacity:8,queue_capacity:40});
    expect(ARCH_6NODE.nodes.find(n=>n.id==="app-1")).toMatchObject({capacity:4,queue_capacity:20});
    expect(api.saveDraft).not.toHaveBeenCalled();
    expect(api.createScenario).toHaveBeenCalledWith("proj-1",expect.objectContaining({durationS:10,warmupS:1,drainS:1,seed:42}));
  });

});
