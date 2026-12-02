export interface Project {
  id: string;
  name: string;
  description: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectListResponse {
  items: Project[];
  total: number;
  limit: number;
  offset: number;
}

export interface HealthReadyResponse {
  status: string;
  database: string;
}

export interface ApiErrorPayload {
  error: {
    code: string;
    message: string;
    details?: unknown[];
  };
}

export interface ArchitectureVersion {
  id: string;
  projectId: string;
  version: number;
  name: string;
  description: string;
  nodes: Record<string, unknown>[];
  edges: Record<string, unknown>[];
  positions?: Record<string, { x: number; y: number }>;
  requestTimeoutS: number | null;
  schemaVersion: string;
  inputHash: string;
  createdAt: string;
}

export interface ScenarioVersion {
  id: string;
  projectId: string;
  architectureVersionId: string;
  scenarioId: string;
  version: number;
  name: string;
  durationS: number;
  seed: number;
  rateRpsOverride: number | null;
  requestTimeoutSOverride: number | null;
  schemaVersion: string;
  inputHash: string;
  createdAt: string;
}

export interface Experiment {
  id: string;
  projectId: string;
  architectureVersionId: string;
  scenarioVersionId: string;
  inputHash: string;
  seed: number;
  engineVersion: string;
  schemaVersion: string;
  status: "queued" | "running" | "cancellation_requested" | "succeeded" | "failed" | "cancelled";
  jobId: string;
  resultId: string | null;
  error: { code: string; message: string } | null;
  createdAt: string;
  updatedAt: string;
}

export interface SimulationResultMetrics {
  engine_version: string;
  seed: number;
  duration_s: number;
  input_hash: string;
  generated: number;
  successful: number;
  rejected: number;
  failed: number;
  timed_out: number;
  unfinished: number;
  mean_latency_s: number | null;
  p50_latency_s: number | null;
  p95_latency_s: number | null;
  p99_latency_s: number | null;
  throughput_rps: number;
  success_rate?: number | null;
  components?: Record<
    string,
    {
      node_id: string;
      node_type: string;
      arrivals: number;
      completed: number;
      rejected: number;
      utilization: number;
      local_service_utilization: number;
      mean_queue_wait_s: number;
    }
  >;
  load_balancer_metrics?: Record<
    string,
    { node_id: string; routed_per_target: Record<string, number>; routing_failures: number }
  >;
  cache_metrics?: Record<
    string,
    {
      node_id: string;
      lookups: number;
      hits: number;
      misses: number;
      observed_hit_ratio: number | null;
      rejections: number;
    }
  >;
  async_metrics?: {
    submission_attempts: number;
    accepted_jobs: number;
    rejected_submissions: number;
    cancelled_before_commit: number;
    completed_jobs: number;
    failed_jobs: number;
    timed_out_jobs: number;
    unfinished_jobs: number;
    queue_backlog: number;
    mean_processing_latency_s: number | null;
  };
}

export interface ExperimentDetail {
  experiment: Experiment;
  result: SimulationResultMetrics | null;
}
