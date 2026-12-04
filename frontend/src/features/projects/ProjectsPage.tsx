import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowUpRight, Check, Layers, Pencil, Plus, Search, Trash2, X } from "lucide-react";
import { api, ApiClientError } from "../../api/client";
import type { AuthProfile, DashboardSummary, Project } from "../../api/types";

const ONBOARDING_TEMPLATES: {
  id: string;
  name: string;
  description: string;
  nodes: Record<string, unknown>[];
  edges: Record<string, unknown>[];
  positions: Record<string, { x: number; y: number }>;
}[] = [
  {
    id: "3tier",
    name: "3-Tier Web Service",
    description: "Poisson ingress → App Server → Database (executable SimPy slice)",
    nodes: [
      { id: "src-1", type: "traffic_source", rate_rps: 12, distribution: "poisson" },
      { id: "app-1", type: "app_server", capacity: 3, queue_capacity: 12, service_time_s: 0.08 },
      { id: "db-1", type: "database", capacity: 4, queue_capacity: 16, service_time_s: 0.04 },
    ],
    edges: [
      { id: "e-1", source: "src-1", target: "app-1", kind: "sync" },
      { id: "e-2", source: "app-1", target: "db-1", kind: "sync" },
    ],
    positions: {
      "src-1": { x: 80, y: 180 },
      "app-1": { x: 340, y: 180 },
      "db-1": { x: 600, y: 180 },
    },
  },
  {
    id: "cached-api",
    name: "Cached API + Load Balancer",
    description: "Load Balancer → App Server → 75%-hit Cache → Database",
    nodes: [
      { id: "src-1", type: "traffic_source", rate_rps: 20, distribution: "poisson" },
      { id: "lb-1", type: "load_balancer", strategy: "round_robin" },
      { id: "app-1", type: "app_server", capacity: 4, queue_capacity: 16, service_time_s: 0.05 },
      { id: "cache-1", type: "cache", capacity: 20, hit_probability: 0.75, lookup_time_s: 0.004 },
      { id: "db-1", type: "database", capacity: 4, queue_capacity: 16, service_time_s: 0.04 },
    ],
    edges: [
      { id: "e-1", source: "src-1", target: "lb-1", kind: "sync" },
      { id: "e-2", source: "lb-1", target: "app-1", kind: "sync" },
      { id: "e-3", source: "app-1", target: "cache-1", kind: "sync" },
      { id: "e-4", source: "cache-1", target: "db-1", kind: "sync" },
    ],
    positions: {
      "src-1": { x: 60, y: 180 },
      "lb-1": { x: 260, y: 180 },
      "app-1": { x: 460, y: 180 },
      "cache-1": { x: 660, y: 180 },
      "db-1": { x: 860, y: 180 },
    },
  },
  {
    id: "async-worker",
    name: "Event-Driven Queue + Worker",
    description: "App Server with async Message Queue and Background Worker offload",
    nodes: [
      { id: "src-1", type: "traffic_source", rate_rps: 18, distribution: "poisson" },
      { id: "app-1", type: "app_server", capacity: 3, queue_capacity: 12, service_time_s: 0.06 },
      { id: "db-1", type: "database", capacity: 4, queue_capacity: 16, service_time_s: 0.03 },
      { id: "q-1", type: "message_queue", queue_capacity: 40 },
      { id: "wrk-1", type: "background_worker", capacity: 2, service_time_s: 0.08 },
    ],
    edges: [
      { id: "e-1", source: "src-1", target: "app-1", kind: "sync" },
      { id: "e-2", source: "app-1", target: "db-1", kind: "sync" },
      { id: "e-3", source: "app-1", target: "q-1", kind: "async" },
      { id: "e-4", source: "q-1", target: "wrk-1", kind: "async" },
    ],
    positions: {
      "src-1": { x: 80, y: 160 },
      "app-1": { x: 320, y: 160 },
      "db-1": { x: 580, y: 100 },
      "q-1": { x: 580, y: 240 },
      "wrk-1": { x: 820, y: 240 },
    },
  },
];

export function ProjectsPage() {
  const navigate = useNavigate();
  const [projects, setProjects] = useState<Project[]>([]);
  const [total, setTotal] = useState(0);
  const [profile, setProfile] = useState<AuthProfile | null>(null);
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [sortBy, setSortBy] = useState<"updated" | "name" | "oldest">("updated");
  const [showTemplates, setShowTemplates] = useState(false);
  const [creatingTemplate, setCreatingTemplate] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState("");

  const loadProjects = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.listProjects();
      setProjects(data.items);
      setTotal(data.total);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to load projects.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadProjects();
    if (typeof api.getMe === "function") {
      api.getMe().then(setProfile).catch(() => {});
    }
    if (typeof api.getDashboardSummary === "function") {
      api.getDashboardSummary().then(setSummary).catch(() => {});
    }
  }, [loadProjects]);

  const filteredProjects = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = q
      ? projects.filter(
          (p) =>
            p.name.toLowerCase().includes(q) ||
            (p.description && p.description.toLowerCase().includes(q))
        )
      : [...projects];
    if (sortBy === "name") {
      list.sort((a, b) => a.name.localeCompare(b.name));
    } else if (sortBy === "oldest") {
      list.sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
    } else {
      list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    }
    return list;
  }, [projects, searchQuery, sortBy]);

  async function handleStartFromTemplate(tpl: (typeof ONBOARDING_TEMPLATES)[number]) {
    setCreatingTemplate(tpl.id);
    setError(null);
    try {
      const created = await api.createProject({
        name: tpl.name,
        description: tpl.description,
      });
      await api.createArchitecture(created.id, {
        name: `${tpl.name} v1`,
        nodes: tpl.nodes,
        edges: tpl.edges,
        positions: tpl.positions,
      });
      navigate(`/projects/${created.id}/designer`);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to create template project.");
    } finally {
      setCreatingTemplate(null);
    }
  }

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    setSubmitting(true);
    setError(null);
    try {
      const created = await api.createProject({
        name: trimmed,
        description: description.trim(),
      });
      setProjects((prev) => [created, ...prev]);
      setTotal((t) => t + 1);
      setName("");
      setDescription("");
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to create project.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRename(id: string) {
    const trimmed = editingName.trim();
    if (!trimmed) return;
    setError(null);
    try {
      const updated = await api.renameProject(id, trimmed);
      setProjects((prev) => prev.map((p) => (p.id === id ? updated : p)));
      setEditingId(null);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to rename project.");
    }
  }

  async function handleDelete(id: string) {
    setError(null);
    try {
      await api.deleteProject(id);
      setProjects((prev) => prev.filter((p) => p.id !== id));
      setTotal((t) => Math.max(0, t - 1));
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to delete project.");
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-baseline justify-between gap-4 border-b border-[#2A3240] pb-4">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-[#F1F5F9]">Projects</h1>
          <p className="text-xs text-[#8B95A7] mt-0.5">
            Persistent simulation workspaces backed by MongoDB.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setShowTemplates((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded border border-[#2A3240] bg-[#141923] px-3 py-1.5 text-xs font-medium text-[#F1F5F9] hover:border-[#66E3C4]/60"
          >
            <Layers className="h-3.5 w-3.5 text-[#66E3C4]" aria-hidden="true" />
            Starter Templates
          </button>
          <span className="font-mono text-xs tabular-nums text-[#8B95A7]">
            {total} {total === 1 ? "project" : "projects"}
          </span>
        </div>
      </div>

      <section
        aria-labelledby="create-project-heading"
        className="rounded-md border border-[#2A3240] bg-[#141923] p-4"
      >
        <h2 id="create-project-heading" className="text-xs font-medium text-[#8B95A7] mb-3">
          Create New Project
        </h2>
        <form onSubmit={handleCreate} className="grid gap-3 sm:grid-cols-[1fr_1.5fr_auto] sm:items-end">
          <div className="space-y-1">
            <label htmlFor="project-name" className="block text-xs text-[#8B95A7]">
              Project Name
            </label>
            <input
              id="project-name"
              type="text"
              required
              maxLength={120}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Checkout Service"
              className="w-full rounded border border-[#2A3240] bg-[#090B10] px-3 py-1.5 text-sm text-[#F1F5F9] placeholder:text-[#8B95A7]/60 focus:border-[#66E3C4] focus:outline-none"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="project-description" className="block text-xs text-[#8B95A7]">
              Description
            </label>
            <input
              id="project-description"
              type="text"
              maxLength={2000}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Optional workload or topology notes"
              className="w-full rounded border border-[#2A3240] bg-[#090B10] px-3 py-1.5 text-sm text-[#F1F5F9] placeholder:text-[#8B95A7]/60 focus:border-[#66E3C4] focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={submitting || !name.trim()}
            className="inline-flex items-center justify-center gap-1.5 rounded bg-[#66E3C4] px-3.5 py-1.5 text-sm font-medium text-[#090B10] transition-colors hover:bg-[#52D1B2] disabled:opacity-40 disabled:pointer-events-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#66E3C4]"
          >
            <Plus className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
            {submitting ? "Creating..." : "Create Project"}
          </button>
        </form>
      </section>

      {profile && (
        <section
          aria-label="Personal workspace quotas"
          className="grid grid-cols-2 gap-3 rounded-lg border border-[#2A3240] bg-[#141923] p-4 sm:grid-cols-5"
        >
          <div className="col-span-2 sm:col-span-1">
            <div className="text-[11px] font-mono text-[#8B95A7]">Workspace Owner</div>
            <div className="truncate text-xs font-medium text-[#F1F5F9]">
              {profile.email ?? profile.userId}
            </div>
          </div>
          {[
            ["Projects", profile.quotas.projects],
            ["Active Jobs", profile.quotas.activeJobs],
            ["ML Models", profile.quotas.mlModels],
            ["Reports", profile.quotas.reports],
          ].map(([label, q]) => {
            const quota = q as { used: number; limit: number };
            return (
              <div key={label as string} className="rounded border border-[#2A3240] bg-[#090B10] px-3 py-2">
                <div className="text-[11px] text-[#8B95A7]">{label as string}</div>
                <div className="font-mono text-sm tabular-nums text-[#66E3C4]">
                  {quota.used} / {quota.limit}
                </div>
              </div>
            );
          })}
        </section>
      )}

      {error && (
        <div
          role="alert"
          className="rounded border border-[#F87171]/40 bg-[#F87171]/10 px-3.5 py-2.5 text-sm text-[#F87171]"
        >
          {error}
        </div>
      )}

      <section aria-labelledby="projects-list-heading" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="projects-list-heading" className="text-xs font-medium text-[#8B95A7]">
            Saved Projects
          </h2>
          {projects.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[#8B95A7]" aria-hidden="true" />
                <input
                  type="search"
                  aria-label="Search projects"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Filter projects..."
                  className="rounded border border-[#2A3240] bg-[#090B10] pl-8 pr-2.5 py-1 text-xs text-[#F1F5F9] placeholder:text-[#8B95A7]/60 focus:border-[#66E3C4] focus:outline-none"
                />
              </div>
              <select
                aria-label="Sort projects"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as "updated" | "name" | "oldest")}
                className="rounded border border-[#2A3240] bg-[#090B10] px-2.5 py-1 text-xs text-[#F1F5F9] focus:border-[#66E3C4] focus:outline-none"
              >
                <option value="updated">Sort: Recently Updated</option>
                <option value="name">Sort: Name (A–Z)</option>
                <option value="oldest">Sort: Oldest</option>
              </select>
            </div>
          )}
        </div>

        {(showTemplates || (!loading && !error && projects.length === 0)) && (
          <div className="rounded-md border border-[#2A3240] bg-[#141923] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[#F1F5F9]">
                Guided Onboarding Templates
              </span>
              <span className="text-[11px] font-mono text-[#8B95A7]">
                Creates project + initial v1 topology
              </span>
            </div>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              {ONBOARDING_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  disabled={creatingTemplate !== null}
                  onClick={() => handleStartFromTemplate(tpl)}
                  className="rounded border border-[#2A3240] bg-[#090B10] p-3 text-left hover:border-[#66E3C4]/60 transition-colors disabled:opacity-50"
                >
                  <div className="text-xs font-semibold text-[#66E3C4]">
                    {creatingTemplate === tpl.id ? "Creating..." : tpl.name}
                  </div>
                  <div className="mt-1 text-[11px] text-[#8B95A7]">{tpl.description}</div>
                </button>
              ))}
            </div>
          </div>
        )}

        {summary && (summary.activeDrafts.length > 0 || summary.recentExperiments.length > 0) && (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {summary.activeDrafts.length > 0 && (
              <div className="rounded-md border border-[#2A3240] bg-[#141923] p-3.5 space-y-2">
                <div className="text-xs font-medium text-[#F1F5F9]">Continue Unsaved Drafts</div>
                <div className="space-y-1.5">
                  {summary.activeDrafts.slice(0, 3).map((d) => (
                    <Link
                      key={d.projectId}
                      to={`/projects/${d.projectId}/designer`}
                      className="flex items-center justify-between rounded border border-[#2A3240] bg-[#090B10] px-2.5 py-1.5 text-xs hover:border-[#66E3C4]/60"
                    >
                      <span className="truncate font-medium text-[#F1F5F9]">{d.name}</span>
                      <span className="font-mono text-[11px] text-[#66E3C4]">
                        rev {d.revision} · Resume →
                      </span>
                    </Link>
                  ))}
                </div>
              </div>
            )}
            {summary.recentExperiments.length > 0 && (
              <div className="rounded-md border border-[#2A3240] bg-[#141923] p-3.5 space-y-2">
                <div className="text-xs font-medium text-[#F1F5F9]">Recent Simulation Runs</div>
                <div className="space-y-1.5">
                  {summary.recentExperiments.slice(0, 3).map((e) => (
                    <Link
                      key={e.id}
                      to={`/projects/${e.projectId}`}
                      className="flex items-center justify-between rounded border border-[#2A3240] bg-[#090B10] px-2.5 py-1.5 text-xs hover:border-[#818CF8]/60"
                    >
                      <span className="font-mono text-[#F1F5F9]">
                        {e.id.slice(0, 8)} · seed {e.seed ?? "?"}
                      </span>
                      <span className="font-mono text-[11px] text-[#818CF8]">{e.status} →</span>
                    </Link>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {loading ? (
          <div className="rounded-md border border-[#2A3240] bg-[#141923] p-8 text-center text-xs text-[#8B95A7]">
            Loading projects...
          </div>
        ) : error ? (
          <div className="rounded-md border border-[#F87171]/40 bg-[#141923] p-8 text-center space-y-3">
            <p className="text-sm font-medium text-[#F1F5F9]">Unable to load projects</p>
            <p className="text-xs text-[#94A3B8]">{error}</p>
            <button
              type="button"
              onClick={loadProjects}
              className="rounded border border-[#2A3240] bg-[#1B2230] px-3 py-1.5 text-xs font-medium text-[#F1F5F9] hover:border-[#66E3C4]"
            >
              Retry
            </button>
          </div>
        ) : projects.length === 0 ? (
          <div className="rounded-md border border-dashed border-[#2A3240] bg-[#141923]/40 p-10 text-center">
            <p className="text-sm font-medium text-[#F1F5F9]">No projects yet</p>
            <p className="mt-1 text-xs text-[#8B95A7]">
              Create a project above to design architectures and run discrete-event simulations.
            </p>
          </div>
        ) : (
          <div className="overflow-hidden rounded-md border border-[#2A3240] bg-[#141923]">
            <ul className="divide-y divide-[#2A3240]">
              {filteredProjects.map((project) => (
                <li
                  key={project.id}
                  className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between hover:bg-[#1B2230]/50 transition-colors"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    {editingId === project.id ? (
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          aria-label="Edit project name"
                          value={editingName}
                          onChange={(e) => setEditingName(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") handleRename(project.id);
                            if (e.key === "Escape") setEditingId(null);
                          }}
                          className="w-full max-w-sm rounded border border-[#66E3C4] bg-[#090B10] px-2.5 py-1 text-sm text-[#F1F5F9] focus:outline-none"
                          autoFocus
                        />
                        <button
                          type="button"
                          onClick={() => handleRename(project.id)}
                          aria-label="Save project name"
                          className="rounded p-1 text-[#34D399] hover:bg-[#1B2230]"
                        >
                          <Check className="h-4 w-4" strokeWidth={1.5} />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          aria-label="Cancel rename"
                          className="rounded p-1 text-[#8B95A7] hover:bg-[#1B2230]"
                        >
                          <X className="h-4 w-4" strokeWidth={1.5} />
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2.5">
                        <Link
                          to={`/projects/${project.id}/designer`}
                          className="truncate text-sm font-medium text-[#F1F5F9] hover:text-[#66E3C4] transition-colors"
                        >
                          {project.name}
                        </Link>
                        <span className="hidden sm:inline-block rounded border border-[#2A3240] bg-[#090B10] px-1.5 py-0.5 font-mono text-[10px] text-[#8B95A7] tabular-nums">
                          {project.id.slice(0, 8)}
                        </span>
                      </div>
                    )}
                    {project.description && (
                      <p className="truncate text-xs text-[#8B95A7]">{project.description}</p>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="hidden md:inline font-mono text-[11px] text-[#8B95A7] tabular-nums mr-2">
                      {new Date(project.updatedAt).toLocaleDateString()}
                    </span>
                    <Link
                      to={`/projects/${project.id}/designer`}
                      className="inline-flex items-center gap-1 rounded border border-[#2A3240] bg-[#1B2230] px-2.5 py-1 text-xs font-medium text-[#F1F5F9] hover:border-[#66E3C4]/60 transition-colors"
                    >
                      Designer
                      <ArrowUpRight className="h-3.5 w-3.5 text-[#66E3C4]" strokeWidth={1.5} />
                    </Link>
                    <Link
                      to={`/projects/${project.id}`}
                      className="inline-flex items-center rounded border border-[#2A3240] bg-[#090B10] px-2.5 py-1 text-xs font-medium text-[#8B95A7] hover:text-[#F1F5F9] transition-colors"
                    >
                      Experiments
                    </Link>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingId(project.id);
                        setEditingName(project.name);
                      }}
                      aria-label={`Rename ${project.name}`}
                      className="rounded border border-[#2A3240] bg-[#090B10] p-1.5 text-[#8B95A7] hover:text-[#F1F5F9] transition-colors"
                    >
                      <Pencil className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(project.id)}
                      aria-label={`Delete ${project.name}`}
                      className="rounded border border-[#2A3240] bg-[#090B10] p-1.5 text-[#8B95A7] hover:border-[#F87171]/50 hover:text-[#F87171] transition-colors"
                    >
                      <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>
    </div>
  );
}
