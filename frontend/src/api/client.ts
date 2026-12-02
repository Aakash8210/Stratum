import type {
  ApiErrorPayload,
  ArchitectureVersion,
  Experiment,
  ExperimentDetail,
  HealthReadyResponse,
  Project,
  ProjectListResponse,
  ScenarioVersion,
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

async function request<T>(input: string, init?: RequestInit): Promise<T> {
  const response = await fetch(input, {
    ...init,
    headers: {
      "Content-Type": "application/json",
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
      seed: number;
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
    payload: { architectureVersionId: string; scenarioVersionId: string }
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
};
