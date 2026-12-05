import type {
  ApiErrorPayload,
  ArchitectureDraft,
  ArchitectureVersion,
  AuthProfile,
  DashboardSummary,
  Experiment,
  ExperimentComparison,
  ExperimentDetail,
  FailureEventSpec,
  HealthReadyResponse,
  MLDataset,
  MLModel,
  MLPredictionResponse,
  OptimizationStudy,
  Project,
  ProjectListResponse,
  ScenarioVersion,
  SimulationReport,
} from "./types";

export class ApiClientError extends Error {
  code: string;
  status: number;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

let authTokenProvider: (() => Promise<string | null>) | null = null;

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || "").trim().replace(/\/+$/, "");

export function apiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  return `${API_BASE_URL}${path.startsWith("/") ? path : `/${path}`}`;
}

export function setAuthTokenProvider(provider: (() => Promise<string | null>) | null): void {
  authTokenProvider = provider;
}

async function request<T>(input: string, init?: RequestInit): Promise<T> {
  const token = authTokenProvider ? await authTokenProvider() : null;
  const response = await fetch(apiUrl(input), {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...init?.headers,
    },
  });

  if (response.status === 204) {
    return undefined as T;
  }

  const data = (await response.json()) as T | ApiErrorPayload;
  if (!response.ok) {
    const err = (data as ApiErrorPayload)?.error;
    throw new ApiClientError(
      response.status,
      err?.code ?? "unknown_error",
      err?.message ?? `Request failed with status ${response.status}`
    );
  }
  return data as T;
}

export const api = {
  getReadiness(): Promise<HealthReadyResponse> {
    return request<HealthReadyResponse>("/health/ready");
  },
  getMe(): Promise<AuthProfile> {
    return request<AuthProfile>("/api/v1/auth/me");
  },
  listProjects(limit = 50, offset = 0): Promise<ProjectListResponse> {
    return request<ProjectListResponse>(`/api/v1/projects?limit=${limit}&offset=${offset}`);
  },
  createProject(payload: { name: string; description?: string }): Promise<Project> {
    return request<Project>("/api/v1/projects", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },
  renameProject(id: string, name: string): Promise<Project> {
    return request<Project>(`/api/v1/projects/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ name }),
    });
  },
  deleteProject(id: string): Promise<void> {
    return request<void>(`/api/v1/projects/${id}`, {
      method: "DELETE",
    });
  },
  getProject(id: string): Promise<Project> {
    return request<Project>(`/api/v1/projects/${id}`);
  },
  listArchitectures(projectId: string): Promise<{ items: ArchitectureVersion[]; total: number }> {
    return request(`/api/v1/projects/${projectId}/architectures`);
  },
  createArchitecture(
    projectId: string,
    payload: {
      name: string;
      nodes: Record<string, unknown>[];
      edges: Record<string, unknown>[];
      positions?: Record<string, { x: number; y: number }>;
      requestTimeoutS?: number | null;
    }
  ): Promise<ArchitectureVersion> {
    return request(`/api/v1/projects/${projectId}/architectures`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },
  listScenarios(projectId: string): Promise<{ items: ScenarioVersion[]; total: number }> {
    return request(`/api/v1/projects/${projectId}/scenarios`);
  },
  createScenario(
    projectId: string,
    payload: {
      architectureVersionId: string;
      name: string;
      durationS: number;
      warmupS?: number;
      drainS?: number;
      seed: number;
      failureEvents?: FailureEventSpec[];
      rateRpsOverride?: number | null;
      requestTimeoutSOverride?: number | null;
    }
  ): Promise<ScenarioVersion> {
    return request(`/api/v1/projects/${projectId}/scenarios`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },
  listExperiments(projectId: string): Promise<{ items: Experiment[]; total: number }> {
    return request(`/api/v1/projects/${projectId}/experiments`);
  },
  submitExperiment(
    projectId: string,
    payload: {
      architectureVersionId: string;
      scenarioVersionId: string;
      replications?: number;
      idempotencyKey?: string;
      pricingCatalogId?: string;
    }
  ): Promise<{ experiment: Experiment }> {
    return request(`/api/v1/projects/${projectId}/experiments`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },
  getExperiment(projectId: string, experimentId: string): Promise<ExperimentDetail> {
    return request(`/api/v1/projects/${projectId}/experiments/${experimentId}`);
  },
  cancelExperiment(projectId: string, experimentId: string): Promise<void> {
    return request(`/api/v1/projects/${projectId}/experiments/${experimentId}/cancel`, {
      method: "POST",
    });
  },
  listMLDatasets(): Promise<{ items: MLDataset[] }> {
    return request("/api/v1/ml/datasets");
  },
  generateMLDataset(payload: {
    numConfigs: number;
    replicationsPerConfig: number;
    seed: number;
  }): Promise<MLDataset> {
    return request("/api/v1/ml/datasets/generate", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },
  listMLModels(): Promise<{ items: MLModel[] }> {
    return request("/api/v1/ml/models");
  },
  trainMLModel(payload: { datasetId: string; seed: number }): Promise<MLModel> {
    return request("/api/v1/ml/train", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },
  predictArchitecture(payload: {
    projectId: string;
    architectureVersionId: string;
    modelId?: string;
  }): Promise<MLPredictionResponse> {
    return request("/api/v1/ml/predict", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },
  listOptimizations(projectId: string): Promise<{ items: OptimizationStudy[] }> {
    return request(`/api/v1/projects/${projectId}/optimizations`);
  },
  runOptimization(
    projectId: string,
    payload: {
      architectureVersionId: string;
      scenarioVersionId: string;
      maxMonthlyCost?: number | null;
      maxP95LatencyS?: number | null;
      minThroughputRps?: number | null;
      minSuccessRate?: number | null;
      screeningSeeds?: number;
      validationSeeds?: number;
      maxCandidates?: number;
    }
  ): Promise<OptimizationStudy> {
    return request(`/api/v1/projects/${projectId}/optimizations`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },
  saveOptimizedVersion(projectId: string, studyId: string): Promise<ArchitectureVersion> {
    return request(`/api/v1/projects/${projectId}/optimizations/${studyId}/save-version`, {
      method: "POST",
    });
  },
  listComparisons(projectId: string): Promise<{ items: ExperimentComparison[] }> {
    return request(`/api/v1/projects/${projectId}/comparisons`);
  },
  createComparison(
    projectId: string,
    payload: { baselineExperimentId: string; candidateExperimentId: string; name?: string }
  ): Promise<ExperimentComparison> {
    return request(`/api/v1/projects/${projectId}/comparisons`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },
  listReports(projectId: string): Promise<{ items: SimulationReport[] }> {
    return request(`/api/v1/projects/${projectId}/reports`);
  },
  createReport(
    projectId: string,
    payload: { experimentId: string; title?: string; comparisonId?: string }
  ): Promise<SimulationReport> {
    return request(`/api/v1/projects/${projectId}/reports`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },
  getReportExportUrl(projectId: string, reportId: string, format: "json" | "csv" | "html"): string {
    return `/api/v1/projects/${projectId}/reports/${reportId}/export?format=${format}`;
  },
  getDraft(projectId: string): Promise<{ draft: ArchitectureDraft | null }> {
    return request(`/api/v1/projects/${projectId}/draft`);
  },
  saveDraft(
    projectId: string,
    payload: {
      name: string;
      description?: string;
      nodes: Record<string, unknown>[];
      edges: Record<string, unknown>[];
      positions: Record<string, { x: number; y: number }>;
      requestTimeoutS?: number | null;
      baseVersionId?: string | null;
      expectedRevision?: number | null;
    }
  ): Promise<{ draft: ArchitectureDraft }> {
    return request(`/api/v1/projects/${projectId}/draft`, {
      method: "PUT",
      body: JSON.stringify(payload),
    });
  },
  deleteDraft(projectId: string): Promise<void> {
    return request(`/api/v1/projects/${projectId}/draft`, { method: "DELETE" });
  },
  getDashboardSummary(): Promise<DashboardSummary> {
    return request("/api/v1/dashboard/summary");
  },
};
