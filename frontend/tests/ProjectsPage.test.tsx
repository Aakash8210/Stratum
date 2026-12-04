import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { ProjectsPage } from "../src/features/projects/ProjectsPage";
import { api } from "../src/api/client";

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
    getReadiness: vi.fn(),
    listProjects: vi.fn(),
    createProject: vi.fn(),
    renameProject: vi.fn(),
    deleteProject: vi.fn(),
  },
}));

describe("ProjectsPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders empty state when no projects exist", async () => {
    vi.mocked(api.listProjects).mockResolvedValue({
      items: [],
      total: 0,
      limit: 50,
      offset: 0,
    });

    render(
      <MemoryRouter>
        <ProjectsPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("No projects yet")).toBeInTheDocument();
    });
  });

  it("renders persisted projects from API", async () => {
    vi.mocked(api.listProjects).mockResolvedValue({
      items: [
        {
          id: "991e15ed-e74a-4ae4-ba76-a116cd81b11f",
          name: "Core API",
          description: "Baseline topology",
          createdAt: "2026-12-02T10:00:00Z",
          updatedAt: "2026-12-02T10:00:00Z",
        },
      ],
      total: 1,
      limit: 50,
      offset: 0,
    });

    render(
      <MemoryRouter>
        <ProjectsPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("Core API")).toBeInTheDocument();
      expect(screen.getByText("Baseline topology")).toBeInTheDocument();
    });
  });

  it("never shows empty state when project retrieval fails with auth error", async () => {
    const { ApiClientError } = await import("../src/api/client");
    vi.mocked(api.listProjects).mockRejectedValue(
      new ApiClientError(401, "authentication_required", "Authentication required.")
    );

    render(
      <MemoryRouter>
        <ProjectsPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("Unable to load projects")).toBeInTheDocument();
    });
    expect(screen.queryByText("No projects yet")).not.toBeInTheDocument();
  });
});
