import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { ArrowUpRight, Check, Pencil, Plus, Trash2, X } from "lucide-react";
import { api, ApiClientError } from "../../api/client";
import type { Project } from "../../api/types";

export function ProjectsPage() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [total, setTotal] = useState(0);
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
  }, [loadProjects]);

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
      <div className="flex items-baseline justify-between border-b border-[#2A3240] pb-4">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-[#F1F5F9]">Projects</h1>
          <p className="text-xs text-[#8B95A7] mt-0.5">
            Persistent simulation workspaces backed by MongoDB.
          </p>
        </div>
        <span className="font-mono text-xs tabular-nums text-[#8B95A7]">
          {total} {total === 1 ? "project" : "projects"}
        </span>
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

      {error && (
        <div
          role="alert"
          className="rounded border border-[#F87171]/40 bg-[#F87171]/10 px-3.5 py-2.5 text-sm text-[#F87171]"
        >
          {error}
        </div>
      )}

      <section aria-labelledby="projects-list-heading">
        <h2 id="projects-list-heading" className="sr-only">
          Saved Projects
        </h2>

        {loading ? (
          <div className="rounded-md border border-[#2A3240] bg-[#141923] p-8 text-center text-xs text-[#8B95A7]">
            Loading projects...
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
              {projects.map((project) => (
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
