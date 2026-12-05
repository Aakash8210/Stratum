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
  warmupS?: number;
  drainS?: number;
  seed: number;
  rateRpsOverride: number | null;
  requestTimeoutSOverride: number | null;
  failureEvents?: FailureEventSpec[];
  schemaVersion: string;
  inputHash: string;
  createdAt: string;
}

export interface Experiment {
  replications?: number;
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
    pending_submissions?: number;
    completed_jobs: number;
    failed_jobs: number;
    timed_out_jobs: number;
    unfinished_jobs: number;
    queue_backlog: number;
    mean_processing_latency_s: number | null;
  };
  time_series?: {
    bucket_start_s: number;
    arrivals: number;
    completions: number;
    rejections: number;
    timeouts: number;
    async_accepted: number;
    async_completed: number;
    mean_latency_s: number | null;
    component_utilization: Record<string, number>;
    component_queue_length: Record<string, number>;
    edge_transfers: Record<string, number>;
  }[];
  latency_histogram?: {
    lower_s: number;
    upper_s: number;
    count: number;
  }[];
  replication_summary?: {
    num_replications: number;
    seeds: number[];
    mean_latency_s: { mean: number | null; ci_lower: number | null; ci_upper: number | null; n: number };
    p95_latency_s: { mean: number | null; ci_lower: number | null; ci_upper: number | null; n: number };
    throughput_rps: { mean: number | null; ci_lower: number | null; ci_upper: number | null; n: number };
    success_rate: { mean: number | null; ci_lower: number | null; ci_upper: number | null; n: number };
  };
  component_uptime?: Record<string, number>;
  failure_reasons?: Record<string, number>;
  outage_events_recorded?: {
    id: string;
    kind: string;
    target_id: string;
    start_s: number;
    end_s: number;
  }[];
  cost_estimate?: CostEstimateResult;
  bottlenecks?: BottleneckFinding[];
}

export interface ComponentCostBreakdown {
  node_id: string;
  node_type: string;
  provisioned_slots: number;
  observed_utilization: number | null;
  pricing_available: boolean;
  hourly_provisioned_cost: string | null;
  hourly_usage_cost: string | null;
  hourly_total_cost: string | null;
  monthly_estimated_cost: string | null;
  period_cost: string | null;
}

export interface CostEstimateResult {
  status: "complete" | "incomplete";
  currency: string;
  catalog_id: string;
  catalog_version: number;
  source: string;
  effective_date: string;
  monthly_hours: string;
  missing_component_types: string[];
  hourly_total_cost: string | null;
  monthly_estimated_cost: string | null;
  period_cost: string | null;
  cost_per_successful_request: string | null;
  components: ComponentCostBreakdown[];
}

export interface CandidateChange {
  priority: number;
  target_node_id: string;
  parameter: string;
  current_value: number | string;
  proposed_value: number | string;
  rationale: string;
  expected_effect: string;
  trade_off: string;
}

export interface BottleneckFinding {
  component_id: string;
  component_type: string;
  severity: "critical" | "warning";
  category: string;
  title: string;
  supporting_metrics: Record<string, number | string>;
  explanation: string;
  trigger_reason?: string;
  impact?: string;
  validation_step?: string;
  recommendations: string[];
  candidate_changes?: CandidateChange[];
  limitations: string;
}

export interface MLDataset {
  id: string;
  datasetVersion: string;
  featureSchemaVersion: string;
  engineVersion: string;
  seed: number;
  numConfigs: number;
  replicationsPerConfig: number;
  rowCount: number;
  excludedUndefinedRows: number;
  sha256: string;
  createdAt: string;
}

export interface MLTargetEval {
  validation: Record<string, { mae: number; rmse: number; r2: number }>;
  selectedModel: string;
  beatsDummyBaseline: boolean;
  test: { mae: number; rmse: number; r2: number };
}

export interface MLModel {
  id: string;
  datasetId: string;
  featureSchemaVersion: string;
  splitCounts: { train: number; validation: number; test: number };
  selectedModels: Record<string, string>;
  evaluations: Record<string, MLTargetEval>;
  testScatter: Record<string, { actual: number; predicted: number }[]>;
  sha256: string;
  createdAt: string;
}

export interface MLPredictionResponse {
  id?: string;
  eligible: boolean;
  reasons: string[];
  predictions: { mean_latency_s: number; p95_latency_s: number; throughput_rps: number } | null;
  modelId: string;
  selectedModels?: Record<string, string>;
  disclaimer: string;
}

export interface OptimizationCandidate {
  candidate_id: string;
  label: string;
  is_baseline: boolean;
  is_selected: boolean;
  feasible_screening: boolean;
  monthly_cost: number;
  mean_p95_latency_s: number | null;
  mean_throughput_rps: number;
  mean_success_rate: number | null;
}

export interface OptimizationValidation {
  seeds: number[];
  monthly_cost: string;
  p95_latency_s: { mean: number | null; ci_lower: number | null; ci_upper: number | null; n: number };
  throughput_rps: { mean: number | null; ci_lower: number | null; ci_upper: number | null; n: number };
  success_rate: { mean: number | null; ci_lower: number | null; ci_upper: number | null; n: number };
}

export interface OptimizationStudy {
  id: string;
  projectId: string;
  architectureVersionId: string;
  scenarioVersionId: string;
  status:
    | "validated_recommendation"
    | "inconclusive_validation"
    | "no_feasible_configuration"
    | "incomplete_pricing";
  rationale: string;
  limitations: string;
  screening_seeds: number[];
  validation_seeds: number[];
  candidates_evaluated: number;
  candidates: OptimizationCandidate[];
  baseline_validation: OptimizationValidation | null;
  recommended_validation: OptimizationValidation | null;
  createdAt: string;
}

export interface FailureEventSpec {
  id: string;
  kind: "component_outage" | "network_degradation";
  target_id: string;
  start_s: number;
  duration_s: number;
  extra_latency_s?: number;
  drop_probability?: number;
}

export interface ExperimentDetail {
  experiment: Experiment;
  result: SimulationResultMetrics | null;
}

export interface ComparisonDelta {
  baseline: number | null;
  candidate: number | null;
  absolute: number | null;
  relative_pct: number | null;
}

export interface ExperimentComparison {
  id: string;
  projectId: string;
  name: string;
  createdAt: string;
  baselineExperimentId: string;
  candidateExperimentId: string;
  warnings: string[];
  metrics: {
    mean_latency_s: ComparisonDelta;
    p95_latency_s: ComparisonDelta;
    throughput_rps: ComparisonDelta;
    success_rate: ComparisonDelta;
    monthly_cost_usd: ComparisonDelta;
    bottleneck_count: ComparisonDelta;
  };
}

export interface SimulationReport {
  id: string;
  projectId: string;
  experimentId: string;
  title: string;
  createdAt: string;
  payload: Record<string, unknown>;
}

export interface QuotaUsage {
  used: number;
  limit: number;
}

export interface AuthProfile {
  userId: string;
  email: string | null;
  authMode: "local_dev" | "clerk";
  quotas: {
    projects: QuotaUsage;
    activeJobs: QuotaUsage;
    mlDatasets: QuotaUsage;
    mlModels: QuotaUsage;
    reports: QuotaUsage;
  };
}

export interface ArchitectureDraft {
  projectId: string;
  ownerId: string;
  name: string;
  description: string;
  nodes: Record<string, unknown>[];
  edges: Record<string, unknown>[];
  positions: Record<string, { x: number; y: number }>;
  requestTimeoutS?: number | null;
  baseVersionId?: string | null;
  revision: number;
  updatedAt: string;
}

export interface DashboardSummary {
  projects: { id: string; name: string; description: string; updatedAt: string }[];
  recentArchitectures: {
    id: string;
    projectId: string;
    version: number;
    name: string;
    nodeCount: number;
    createdAt: string;
  }[];
  recentExperiments: {
    id: string;
    projectId: string;
    status: string;
    seed: number | null;
    createdAt: string;
  }[];
  activeDrafts: ArchitectureDraft[];
}
