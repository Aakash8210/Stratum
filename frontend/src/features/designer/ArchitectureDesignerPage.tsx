import { InfoPopover } from "../../components/InfoPopover";
import { Modal } from "../../components/Modal";
import {
  addEdge,
  Background,
  BackgroundVariant,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Connection,
} from "@xyflow/react";
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Download,
  PanelRightClose,
  PanelRightOpen,
  Play,
  Redo2,
  Save,
  Search,
  SlidersHorizontal,
  Undo2,
  Upload,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { AnimatePresence, m } from "motion/react";
import { api, ApiClientError } from "../../api/client";
import { STRATUM_TRANSITIONS } from "../../styles/motion";
import type { ArchitectureVersion, Project } from "../../api/types";
import { useCommandActions } from "../../components/CommandContext";
import { COMPONENT_HELP, DESIGNER_CONCEPTS_HELP } from "../help/helpRegistry";
import {
  ALLOWED_TARGETS,
  COMPONENT_CATALOG,
  makeFullCloudTemplate,
  makeVerticalSliceTemplate,
  stripInternalConfig,
  validateDesignerGraph,
  type ComponentType,
  type InfraEdge,
  type InfraNode,
} from "./catalog";
import { InfraNodeCard } from "./InfraNode";
import { InspectorPanel } from "./InspectorPanel";

const nodeTypes = { infra: InfraNodeCard };
const MAX_HISTORY = 30;

function styleEdge(edge: InfraEdge): InfraEdge {
  const isAsync = edge.data?.kind === "async";
  return {
    ...edge,
    animated: false,
    style: {
      stroke: isAsync ? "#818CF8" : "#66E3C4",
      strokeWidth: 1.75,
      strokeDasharray: isAsync ? "5 4" : undefined,
    },
    markerEnd: {
      type: MarkerType.ArrowClosed,
      color: isAsync ? "#818CF8" : "#66E3C4",
      width: 16,
      height: 16,
    },
    label: isAsync ? "async" : undefined,
    labelStyle: { fill: "#818CF8", fontSize: 10, fontFamily: "var(--font-mono)" },
    labelBgStyle: { fill: "#090B10" },
  };
}

function DesignerInner() {
  const { projectId } = useParams<{ projectId: string }>();
  const navigate = useNavigate();
  const { fitView, screenToFlowPosition } = useReactFlow();
  const { registerActions } = useCommandActions();

  const initial = useMemo(() => makeVerticalSliceTemplate(), []);
  const [nodes, setNodes, onNodesChange] = useNodesState<InfraNode>(initial.nodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState<InfraEdge>(initial.edges.map(styleEdge));

  const [project, setProject] = useState<Project | null>(null);
  const [versions, setVersions] = useState<ArchitectureVersion[]>([]);
  const [activeVersionId, setActiveVersionId] = useState<string>("");
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [runningSim, setRunningSim] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [draftRevision, setDraftRevision] = useState<number | null>(null);
  const [draftStatus, setDraftStatus] = useState<
    "idle" | "saving" | "saved" | "conflict" | "recovered" | "error"
  >("idle");
  const [draftConflict, setDraftConflict] = useState(false);

  const [guideOpen, setGuideOpen] = useState(false);
  const [simSettingsOpen, setSimSettingsOpen] = useState(false);
  const [simDurationS, setSimDurationS] = useState("20");
  const [simWarmupS, setSimWarmupS] = useState("0");
  const [simDrainS, setSimDrainS] = useState("0");
  const [simSeed, setSimSeed] = useState("42");
  const [simReps, setSimReps] = useState("1");
  const simIdempotencyRef = useRef<string | null>(null);

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const inspectorToggleRef = useRef<HTMLButtonElement>(null);
  const [inspectorOpen, setInspectorOpen] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth >= 768 : true
  );
  const [libraryQuery, setLibraryQuery] = useState("");
  const [validationOpen, setValidationOpen] = useState(true);

  const [history, setHistory] = useState<{ nodes: InfraNode[]; edges: InfraEdge[] }[]>([]);
  const [future, setFuture] = useState<{ nodes: InfraNode[]; edges: InfraEdge[] }[]>([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const pushHistory = useCallback((currNodes: InfraNode[], currEdges: InfraEdge[]) => {
    setHistory((h) => [...h.slice(-(MAX_HISTORY - 1)), { nodes: currNodes, edges: currEdges }]);
    setFuture([]);
    setDirty(true);
  }, []);

  const loadVersionIntoCanvas = useCallback(
    (v: ArchitectureVersion) => {
      const loadedNodes: InfraNode[] = v.nodes.map((n, idx) => {
        const id = String(n.id);
        const type = String(n.type) as ComponentType;
        const pos = v.positions?.[id] ?? { x: 80 + idx * 260, y: 180 };
        const { id: _id, type: _type, label, ...rest } = n;
        const catalogMeta = COMPONENT_CATALOG.find((c) => c.type === type);
        return {
          id,
          type: "infra",
          position: { x: pos.x ?? 80 + idx * 260, y: pos.y ?? 180 },
          data: {
            componentType: type,
            label: typeof label === "string" ? label : catalogMeta?.label ?? type,
            config: rest,
          },
        };
      });
      const loadedEdges: InfraEdge[] = v.edges.map((e) =>
        styleEdge({
          id: String(e.id),
          source: String(e.source),
          target: String(e.target),
          data: { kind: e.kind === "async" ? "async" : "sync" },
        })
      );
      setNodes(loadedNodes);
      setEdges(loadedEdges);
      setActiveVersionId(v.id);
      setDirty(false);
      setDraftStatus("idle");
      setStatusMsg(null);
      setHistory([]);
      setFuture([]);
      setTimeout(() => fitView({ padding: 0.2 }), 50);
    },
    [fitView, setEdges, setNodes]
  );

  useEffect(() => {
    if (!projectId) return;
    Promise.all([
      api.getProject(projectId),
      api.listArchitectures(projectId),
      api.getDraft(projectId).catch(() => ({ draft: null })),
    ])
      .then(([p, archList, draftResp]) => {
        setProject(p);
        setVersions(archList.items);
        if (draftResp.draft && draftResp.draft.nodes.length > 0) {
          const d = draftResp.draft;
          const loadedNodes: InfraNode[] = d.nodes.map((raw, idx) => {
            const n = raw as Record<string, unknown>;
            const id = String(n.id ?? `node-${idx}`);
            const type = (n.type as ComponentType) ?? "app_server";
            const pos = d.positions?.[id] ?? { x: 80 + idx * 260, y: 180 };
            const { id: _id, type: _type, label, ...rest } = n;
            const catalogMeta = COMPONENT_CATALOG.find((c) => c.type === type);
            return {
              id,
              type: "infra",
              position: { x: pos.x ?? 80 + idx * 260, y: pos.y ?? 180 },
              data: {
                componentType: type,
                label: typeof label === "string" ? label : catalogMeta?.label ?? type,
                config: rest,
              },
            };
          });
          const loadedEdges: InfraEdge[] = d.edges.map((raw) => {
            const e = raw as Record<string, unknown>;
            return styleEdge({
              id: String(e.id),
              source: String(e.source),
              target: String(e.target),
              data: { kind: e.kind === "async" ? "async" : "sync" },
            });
          });
          setNodes(loadedNodes);
          setEdges(loadedEdges);
          setActiveVersionId(d.baseVersionId ?? archList.items[0]?.id ?? "");
          setDraftRevision(d.revision);
          setDraftStatus("recovered");
          setStatusMsg(`Draft rev ${d.revision} recovered`);
          setDirty(false);
          setTimeout(() => fitView({ padding: 0.2 }), 50);
        } else {
          setDraftRevision(0);
          if (archList.items.length > 0) {
            loadVersionIntoCanvas(archList.items[0]);
          }
        }
      })
      .catch((err) => {
        setErrorMsg(err instanceof ApiClientError ? err.message : "Failed to load project.");
      });
  }, [fitView, projectId, loadVersionIntoCanvas, setEdges, setNodes]);

  const validation = useMemo(() => validateDesignerGraph(nodes, edges), [nodes, edges]);

  const buildApiPayload = useCallback(() => {
    const positions: Record<string, { x: number; y: number }> = {};
    const apiNodes = nodes.map((n) => {
      positions[n.id] = { x: Math.round(n.position.x), y: Math.round(n.position.y) };
      const cleanCfg = stripInternalConfig(n.data.config);
      const base: Record<string, unknown> = {
        id: n.id,
        type: n.data.componentType,
        ...cleanCfg,
      };
      if (
        n.data.componentType !== "traffic_source" &&
        n.data.componentType !== "app_server" &&
        n.data.componentType !== "database"
      ) {
        base.label = n.data.label;
      }
      return base;
    });
    const apiEdges = edges.map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      kind: e.data?.kind ?? "sync",
    }));
    return { apiNodes, apiEdges, positions };
  }, [edges, nodes]);

  useEffect(() => {
    if (!projectId || !dirty || draftConflict || draftRevision === null) return;
    if (!validation.isDesignValid) {
      return;
    }
    setDraftStatus("saving");
    const timer = window.setTimeout(async () => {
      try {
        const { apiNodes, apiEdges, positions } = buildApiPayload();
        const res = await api.saveDraft(projectId, {
          name: `${project?.name ?? "Architecture"} Draft`,
          nodes: apiNodes,
          edges: apiEdges,
          positions,
          baseVersionId: activeVersionId || null,
          expectedRevision: draftRevision,
        });
        setDraftRevision(res.draft.revision);
        setDraftStatus("saved");
      } catch (err) {
        if (err instanceof ApiClientError && err.code === "draft_conflict") {
          setDraftConflict(true);
          setDraftStatus("conflict");
          setErrorMsg(null);
        } else {
          setDraftStatus("error");
        }
      }
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [
    activeVersionId,
    buildApiPayload,
    dirty,
    draftConflict,
    draftRevision,
    project?.name,
    projectId,
    validation.isDesignValid,
  ]);

  const selectedNode = useMemo(
    () => nodes.find((n) => n.id === selectedNodeId) ?? null,
    [nodes, selectedNodeId]
  );
  const selectedEdge = useMemo(
    () => edges.find((e) => e.id === selectedEdgeId) ?? null,
    [edges, selectedEdgeId]
  );

  const addComponent = useCallback(
    (type: ComponentType, position?: { x: number; y: number }) => {
      const meta = COMPONENT_CATALOG.find((c) => c.type === type);
      if (!meta) return;
      pushHistory(nodes, edges);
      const id = `${meta.shortTag.toLowerCase()}-${Date.now().toString(36).slice(-4)}`;
      const pos = position ?? { x: 160 + (nodes.length % 4) * 70, y: 140 + (nodes.length % 4) * 50 };
      const newNode: InfraNode = {
        id,
        type: "infra",
        position: pos,
        data: {
          componentType: type,
          label: meta.label,
          config: { ...meta.defaultConfig },
        },
      };
      setNodes((nds) => [...nds, newNode]);
      setSelectedNodeId(id);
      setSelectedEdgeId(null);
      setInspectorOpen(true);
    },
    [edges, nodes, pushHistory, setNodes]
  );

  const onConnect = useCallback(
    (connection: Connection) => {
      if (!connection.source || !connection.target) return;
      const srcNode = nodes.find((n) => n.id === connection.source);
      const tgtNode = nodes.find((n) => n.id === connection.target);
      if (srcNode && tgtNode) {
        const allowed = ALLOWED_TARGETS[srcNode.data.componentType] ?? [];
        if (!allowed.includes(tgtNode.data.componentType)) {
          setErrorMsg(
            `Unsupported connection: ${srcNode.data.label} cannot connect to ${tgtNode.data.label}. Valid targets: ${
              allowed.length ? allowed.join(", ") : "none (terminal component)"
            }.`
          );
          return;
        }
      }
      setErrorMsg(null);
      pushHistory(nodes, edges);
      const isAsyncTarget =
        tgtNode?.data.componentType === "message_queue" ||
        srcNode?.data.componentType === "message_queue";
      const newEdge: InfraEdge = styleEdge({
        id: `e-${Date.now().toString(36).slice(-5)}`,
        source: connection.source,
        target: connection.target,
        data: { kind: isAsyncTarget ? "async" : "sync" },
      });
      setEdges((eds) => addEdge(newEdge, eds) as InfraEdge[]);
    },
    [edges, nodes, pushHistory, setEdges]
  );

  const handleUndo = useCallback(() => {
    if (history.length === 0) return;
    const prev = history[history.length - 1];
    setFuture((f) => [{ nodes, edges }, ...f]);
    setHistory((h) => h.slice(0, -1));
    setNodes(prev.nodes);
    setEdges(prev.edges);
    setDirty(true);
  }, [edges, history, nodes, setEdges, setNodes]);

  const handleRedo = useCallback(() => {
    if (future.length === 0) return;
    const next = future[0];
    setHistory((h) => [...h, { nodes, edges }]);
    setFuture((f) => f.slice(1));
    setNodes(next.nodes);
    setEdges(next.edges);
    setDirty(true);
  }, [edges, future, nodes, setEdges, setNodes]);

  const handleSave = useCallback(async () => {
    if (!projectId) {
      setErrorMsg("Open a project from Projects to save architecture versions to MongoDB.");
      return;
    }
    if (!validation.isDesignValid) {
      setErrorMsg("Fix configuration or topology validation errors before saving.");
      return;
    }
    setSaving(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const { apiNodes, apiEdges, positions } = buildApiPayload();
      const saved = await api.createArchitecture(projectId, {
        name: `Architecture v${versions.length + 1}`,
        nodes: apiNodes,
        edges: apiEdges,
        positions,
      });
      setVersions((prev) => [saved, ...prev]);
      setActiveVersionId(saved.id);
      setDirty(false);
      setDraftConflict(false);
      setDraftRevision(0);
      setDraftStatus("idle");
      api.deleteDraft(projectId).catch(() => {});
      setStatusMsg(`Saved version v${saved.version}`);
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : "Failed to save architecture.");
    } finally {
      setSaving(false);
    }
  }, [buildApiPayload, projectId, validation.isDesignValid, versions.length]);

  const handleRunSimulation = useCallback(async () => {
    if (!projectId) {
      setErrorMsg("Open a project to run simulations.");
      return;
    }
    if (runningSim) return;
    if (!validation.isDesignValid || !validation.isExecutableSlice) {
      setErrorMsg("Fix configuration and topology validation errors before simulating.");
      return;
    }
    const dur = Number(simDurationS);
    const warmup = Number(simWarmupS || "0");
    const drain = Number(simDrainS || "0");
    const seedVal = Number(simSeed);
    const repsVal = Number(simReps);
    if (!Number.isFinite(dur) || dur <= 0 || !Number.isInteger(seedVal) || seedVal < 0 || !Number.isInteger(repsVal) || repsVal < 1 || repsVal > 20) {
      setErrorMsg("Invalid simulation settings: duration > 0, seed >= 0, replications 1–20.");
      return;
    }

    setRunningSim(true);
    setErrorMsg(null);
    const idemKey =
      simIdempotencyRef.current ??
      (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `sim-${Date.now()}`);
    simIdempotencyRef.current = idemKey;
    try {
      let verId = activeVersionId;
      if (dirty || !verId) {
        const { apiNodes, apiEdges, positions } = buildApiPayload();
        const saved = await api.createArchitecture(projectId, {
          name: `Architecture v${versions.length + 1}`,
          nodes: apiNodes,
          edges: apiEdges,
          positions,
        });
        verId = saved.id;
        setVersions((prev) => [saved, ...prev]);
        setActiveVersionId(verId);
        setDirty(false);
      }
      const scen = await api.createScenario(projectId, {
        architectureVersionId: verId,
        name: `Run ${dur}s (seed ${seedVal})`,
        durationS: dur,
        warmupS: warmup,
        drainS: drain,
        seed: seedVal,
      });
      const sub = await api.submitExperiment(projectId, {
        architectureVersionId: verId,
        scenarioVersionId: scen.id,
        replications: repsVal,
        idempotencyKey: idemKey,
      });
      simIdempotencyRef.current = null;
      navigate(`/projects/${projectId}?experiment=${sub.experiment.id}`);
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : "Failed to submit simulation.");
    } finally {
      setRunningSim(false);
    }
  }, [
    activeVersionId,
    buildApiPayload,
    dirty,
    navigate,
    projectId,
    runningSim,
    simDrainS,
    simDurationS,
    simReps,
    simSeed,
    simWarmupS,
    validation.isDesignValid,
    validation.isExecutableSlice,
    versions.length,
  ]);

  const handleExportJson = useCallback(() => {
    const payload = JSON.stringify({ nodes, edges }, null, 2);
    const blob = new Blob([payload], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "stratum-architecture.json";
    a.click();
    URL.revokeObjectURL(url);
  }, [edges, nodes]);

  const handleImportJson = useCallback(
    (file: File) => {
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(String(reader.result));
          if (!Array.isArray(parsed.nodes) || !Array.isArray(parsed.edges)) {
            setErrorMsg("Invalid architecture JSON file.");
            return;
          }
          pushHistory(nodes, edges);
          setNodes(parsed.nodes);
          setEdges(parsed.edges.map(styleEdge));
          setTimeout(() => fitView({ padding: 0.2 }), 50);
        } catch {
          setErrorMsg("Could not parse JSON file.");
        }
      };
      reader.readAsText(file);
    },
    [edges, fitView, nodes, pushHistory, setEdges, setNodes]
  );

  useEffect(() => {
    registerActions([
      {
        id: "designer-save",
        label: "Save Architecture Version",
        group: "Designer",
        shortcut: "⌘S",
        onSelect: () => {
          void handleSave();
        },
      },
      {
        id: "designer-fit",
        label: "Fit Canvas View",
        group: "Designer",
        onSelect: () => fitView({ padding: 0.2 }),
      },
      {
        id: "designer-run",
        label: "Run Simulation",
        group: "Simulation",
        onSelect: () => {
          void handleRunSimulation();
        },
      },
      ...COMPONENT_CATALOG.map((item) => ({
        id: `add-${item.type}`,
        label: `Add ${item.label}`,
        group: "Components",
        onSelect: () => addComponent(item.type),
      })),
    ]);
    return () => registerActions([]);
  }, [addComponent, fitView, handleRunSimulation, handleSave, registerActions]);

  const filteredCatalog = useMemo(() => {
    const q = libraryQuery.trim().toLowerCase();
    if (!q) return COMPONENT_CATALOG;
    return COMPONENT_CATALOG.filter(
      (c) => c.label.toLowerCase().includes(q) || c.description.toLowerCase().includes(q)
    );
  }, [libraryQuery]);

  const onDrop = useCallback(
    (e: DragEvent) => {
      e.preventDefault();
      const type = e.dataTransfer.getData("application/stratum-node") as ComponentType;
      if (!type) return;
      const pos = screenToFlowPosition({ x: e.clientX, y: e.clientY });
      addComponent(type, pos);
    },
    [addComponent, screenToFlowPosition]
  );

  return (
    <div className="flex flex-1 flex-col min-h-0 bg-[#090B10]">
      {/* Top Designer Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#2A3240] bg-[#141923] px-3 py-2">
        <div className="flex items-center gap-2.5">
          {project ? (
            <Link
              to={`/projects/${project.id}`}
              className="text-xs font-medium text-[#F1F5F9] hover:text-[#66E3C4]"
            >
              {project.name}
            </Link>
          ) : (
            <span className="text-xs font-medium text-[#8B95A7]">Sandbox Canvas</span>
          )}

          {versions.length > 0 && (
            <select
              aria-label="Architecture version"
              value={activeVersionId}
              onChange={(e) => {
                const found = versions.find((v) => v.id === e.target.value);
                if (found) loadVersionIntoCanvas(found);
              }}
              className="rounded border border-[#2A3240] bg-[#090B10] px-2 py-1 font-mono text-xs text-[#F1F5F9]"
            >
              {versions.map((v) => (
                <option key={v.id} value={v.id}>
                  v{v.version} · {v.inputHash.slice(0, 6)}
                </option>
              ))}
            </select>
          )}

          {dirty && (
            <span className="rounded bg-[#FBBF24]/15 px-1.5 py-0.5 font-mono text-[10px] text-[#FBBF24]">
              Unsaved
            </span>
          )}
          {statusMsg && !statusMsg.startsWith("Draft ") && (
            <span className="font-mono text-[11px] text-[#34D399]">{statusMsg}</span>
          )}
          {projectId && draftStatus !== "idle" && (
            <span
              className={`rounded border px-2 py-0.5 font-mono text-[11px] ${
                draftStatus === "conflict"
                  ? "border-[#F87171]/60 bg-[#F87171]/10 text-[#F87171]"
                  : draftStatus === "saving"
                  ? "border-[#818CF8]/50 bg-[#818CF8]/10 text-[#818CF8]"
                  : "border-[#2A3240] bg-[#090B10] text-[#66E3C4]"
              }`}
            >
              {draftStatus === "saving"
                ? "Saving draft..."
                : draftStatus === "saved"
                ? `Draft saved (rev ${draftRevision ?? 1})`
                : draftStatus === "recovered"
                ? `Draft recovered (rev ${draftRevision ?? 1})`
                : draftStatus === "error"
                ? "Autosave failed (unsaved work kept)"
                : "Draft conflict"}
            </span>
          )}
          {!validation.isDesignValid && (
            <span className="rounded border border-[#F87171]/50 bg-[#F87171]/10 px-2 py-0.5 font-mono text-[11px] text-[#F87171]">
              Invalid configuration ({validation.issues.length})
            </span>
          )}
          {errorMsg && (
            <span role="alert" className="font-mono text-[11px] text-[#F87171]">
              {errorMsg}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 max-w-full">
          <select
            aria-label="Load template"
            defaultValue=""
            onChange={(e) => {
              if (!e.target.value) return;
              pushHistory(nodes, edges);
              const tpl =
                e.target.value === "full" ? makeFullCloudTemplate() : makeVerticalSliceTemplate();
              setNodes(tpl.nodes);
              setEdges(tpl.edges.map(styleEdge));
              setTimeout(() => fitView({ padding: 0.25 }), 50);
              e.target.value = "";
            }}
            className="rounded border border-[#2A3240] bg-[#090B10] px-2 py-1 text-xs text-[#8B95A7] hover:text-[#F1F5F9]"
          >
            <option value="" disabled>
              Templates...
            </option>
            <option value="slice">Vertical Slice (Executable)</option>
            <option value="full">7-Component Cloud (Design)</option>
          </select>

          <button
            type="button"
            onClick={handleUndo}
            disabled={history.length === 0}
            aria-label="Undo"
            className="rounded border border-[#2A3240] bg-[#090B10] p-1.5 text-[#8B95A7] hover:text-[#F1F5F9] disabled:opacity-40"
          >
            <Undo2 className="h-3.5 w-3.5" strokeWidth={1.5} />
          </button>
          <button
            type="button"
            onClick={handleRedo}
            disabled={future.length === 0}
            aria-label="Redo"
            className="rounded border border-[#2A3240] bg-[#090B10] p-1.5 text-[#8B95A7] hover:text-[#F1F5F9] disabled:opacity-40"
          >
            <Redo2 className="h-3.5 w-3.5" strokeWidth={1.5} />
          </button>

          <button
            type="button"
            onClick={handleExportJson}
            aria-label="Export JSON"
            className="rounded border border-[#2A3240] bg-[#090B10] p-1.5 text-[#8B95A7] hover:text-[#F1F5F9]"
          >
            <Download className="h-3.5 w-3.5" strokeWidth={1.5} />
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            aria-label="Import JSON"
            className="rounded border border-[#2A3240] bg-[#090B10] p-1.5 text-[#8B95A7] hover:text-[#F1F5F9]"
          >
            <Upload className="h-3.5 w-3.5" strokeWidth={1.5} />
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleImportJson(f);
            }}
          />

          {projectId && (
            <>
              <button
                type="button"
                onClick={handleSave}
                disabled={saving || !validation.isDesignValid}
                className="inline-flex items-center gap-1.5 rounded border border-[#2A3240] bg-[#1B2230] px-2.5 py-1 text-xs font-medium text-[#F1F5F9] hover:border-[#66E3C4]/60 disabled:opacity-40"
              >
                <Save className="h-3.5 w-3.5 text-[#66E3C4]" strokeWidth={1.5} />
                {saving ? "Saving..." : "Save Version"}
              </button>
              <button
                type="button"
                onClick={() => setSimSettingsOpen((o) => !o)}
                aria-expanded={simSettingsOpen}
                aria-label="Simulation settings"
                className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-xs font-medium transition-colors ${
                  simSettingsOpen
                    ? "border-[#66E3C4] bg-[#66E3C4]/10 text-[#66E3C4]"
                    : "border-[#2A3240] bg-[#090B10] text-[#8B95A7] hover:text-[#F1F5F9]"
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" strokeWidth={1.5} />
                Sim Settings
              </button>
              <button
                type="button"
                onClick={handleRunSimulation}
                disabled={runningSim || !validation.isDesignValid || !validation.isExecutableSlice}
                className="inline-flex items-center gap-1.5 rounded bg-[#66E3C4] px-2.5 py-1 text-xs font-medium text-[#090B10] hover:bg-[#52D1B2] disabled:opacity-40"
              >
                <Play className="h-3.5 w-3.5" strokeWidth={2} />
                {runningSim ? "Starting..." : "Simulate"}
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => setGuideOpen((o) => !o)}
            aria-expanded={guideOpen}
            aria-label="Designer Guide"
            className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-xs font-medium transition-colors ${
              guideOpen
                ? "border-[#818CF8] bg-[#818CF8]/10 text-[#818CF8]"
                : "border-[#2A3240] bg-[#090B10] text-[#8B95A7] hover:text-[#F1F5F9]"
            }`}
          >
            <BookOpen className="h-3.5 w-3.5" strokeWidth={1.5} />
            Guide
          </button>

          <button
            type="button"
            onClick={() => setInspectorOpen((o) => !o)}
            ref={inspectorToggleRef}
            aria-expanded={inspectorOpen}
            aria-controls="designer-inspector"
            aria-label="Toggle inspector"
            className="rounded border border-[#2A3240] bg-[#090B10] p-1.5 text-[#8B95A7] hover:text-[#F1F5F9]"
          >
            {inspectorOpen ? (
              <PanelRightClose className="h-3.5 w-3.5" strokeWidth={1.5} />
            ) : (
              <PanelRightOpen className="h-3.5 w-3.5" strokeWidth={1.5} />
            )}
          </button>
        </div>
      </div>

      {!projectId && (
        <div className="border-b border-[#818CF8]/30 bg-[#818CF8]/10 px-4 py-2 text-xs text-[#CBD5E1] flex flex-wrap items-center justify-between gap-2">
          <span>
            <strong className="text-[#F1F5F9]">Generic Sandbox:</strong> Experiment freely here, or open a project from{" "}
            <Link to="/" className="underline text-[#66E3C4]">
              Projects
            </Link>{" "}
            and click <strong>Designer</strong> to save immutable versions and run simulations.
          </span>
        </div>
      )}

      {projectId && draftConflict && (
        <div
          role="alert"
          className="border-b border-[#FBBF24]/40 bg-[#FBBF24]/10 px-4 py-2 text-xs text-[#F1F5F9] flex flex-wrap items-center justify-between gap-2"
        >
          <span>
            <strong>Draft revision conflict:</strong> Another session updated the saved draft. Your local edits are preserved.
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={async () => {
                const resp = await api.getDraft(projectId);
                if (resp.draft) {
                  setDraftRevision(resp.draft.revision);
                  setDraftConflict(false);
                  setDraftStatus("recovered");
                  setDirty(false);
                  setStatusMsg(`Reloaded server draft rev ${resp.draft.revision}`);
                  const d = resp.draft;
                  setNodes(
                    d.nodes.map((raw, idx) => {
                      const n = raw as Record<string, unknown>;
                      const id = String(n.id ?? `node-${idx}`);
                      const type = (n.type as ComponentType) ?? "app_server";
                      const pos = d.positions?.[id] ?? { x: 80 + idx * 260, y: 180 };
                      const { id: _id, type: _type, label, ...rest } = n;
                      const catalogMeta = COMPONENT_CATALOG.find((c) => c.type === type);
                      return {
                        id,
                        type: "infra",
                        position: { x: pos.x ?? 80 + idx * 260, y: pos.y ?? 180 },
                        data: {
                          componentType: type,
                          label: typeof label === "string" ? label : catalogMeta?.label ?? type,
                          config: rest,
                        },
                      };
                    })
                  );
                  setEdges(
                    d.edges.map((raw) => {
                      const e = raw as Record<string, unknown>;
                      return styleEdge({
                        id: String(e.id),
                        source: String(e.source),
                        target: String(e.target),
                        data: { kind: e.kind === "async" ? "async" : "sync" },
                      });
                    })
                  );
                }
              }}
              className="rounded border border-[#2A3240] bg-[#090B10] px-2.5 py-1 text-[11px] font-medium text-[#F1F5F9] hover:border-[#66E3C4]"
            >
              Reload Server Draft
            </button>
            <button
              type="button"
              onClick={async () => {
                const latest = await api.getDraft(projectId);
                const serverRev = latest.draft?.revision ?? 0;
                const { apiNodes, apiEdges, positions } = buildApiPayload();
                const saved = await api.saveDraft(projectId, {
                  name: `${project?.name ?? "Architecture"} Draft`,
                  nodes: apiNodes,
                  edges: apiEdges,
                  positions,
                  baseVersionId: activeVersionId || null,
                  expectedRevision: serverRev,
                });
                setDraftRevision(saved.draft.revision);
                setDraftConflict(false);
                setDraftStatus("saved");
                setDirty(false);
              }}
              className="rounded border border-[#FBBF24]/60 bg-[#FBBF24]/20 px-2.5 py-1 text-[11px] font-medium text-[#FBBF24] hover:bg-[#FBBF24]/30"
            >
              Keep My Edits &amp; Overwrite
            </button>
          </div>
        </div>
      )}

      {projectId && simSettingsOpen && (
        <div className="border-b border-[#2A3240] bg-[#0F141D] px-4 py-2.5 flex shrink-0 flex-wrap items-end gap-3 text-xs">
          <div>
            <label htmlFor="des-sim-dur" className="block text-[10px] text-[#8B95A7] mb-0.5">
              Duration (s) <InfoPopover label="Duration (s) help" title="Duration (s)">How long workload arrivals are generated, in simulated seconds.</InfoPopover>
            </label>
            <input
              id="des-sim-dur"
              type="number"
              step="0.5"
              min="0.5"
              value={simDurationS}
              onChange={(e) => setSimDurationS(e.target.value)}
              className="w-20 rounded border border-[#2A3240] bg-[#090B10] px-2 py-1 font-mono text-xs text-[#F1F5F9]"
            />
          </div>
          <div>
            <label htmlFor="des-sim-warmup" className="block text-[10px] text-[#8B95A7] mb-0.5">
              Warm-up (s) <InfoPopover label="Warm-up (s) help" title="Warm-up (s)">Initial simulated time excluded from the observation window; must be shorter than duration.</InfoPopover>
            </label>
            <input
              id="des-sim-warmup"
              type="number"
              step="0.5"
              min="0"
              value={simWarmupS}
              onChange={(e) => setSimWarmupS(e.target.value)}
              className="w-20 rounded border border-[#2A3240] bg-[#090B10] px-2 py-1 font-mono text-xs text-[#F1F5F9]"
            />
          </div>
          <div>
            <label htmlFor="des-sim-drain" className="block text-[10px] text-[#8B95A7] mb-0.5">
              Drain (s) <InfoPopover label="Drain (s) help" title="Drain (s)">Extra time after arrivals stop for pending requests to finish.</InfoPopover>
            </label>
            <input
              id="des-sim-drain"
              type="number"
              step="0.5"
              min="0"
              value={simDrainS}
              onChange={(e) => setSimDrainS(e.target.value)}
              className="w-20 rounded border border-[#2A3240] bg-[#090B10] px-2 py-1 font-mono text-xs text-[#F1F5F9]"
            />
          </div>
          <div>
            <label htmlFor="des-sim-seed" className="block text-[10px] text-[#8B95A7] mb-0.5">
              Seed <InfoPopover label="Seed help" title="Seed">Controls random draws. Keep the same seed and inputs when comparing runs.</InfoPopover>
            </label>
            <input
              id="des-sim-seed"
              type="number"
              min="0"
              value={simSeed}
              onChange={(e) => setSimSeed(e.target.value)}
              className="w-20 rounded border border-[#2A3240] bg-[#090B10] px-2 py-1 font-mono text-xs text-[#F1F5F9]"
            />
          </div>
          <div>
            <label htmlFor="des-sim-reps" className="block text-[10px] text-[#8B95A7] mb-0.5">
              Reps (1–20) <InfoPopover label="Reps (1–20) help" title="Reps (1–20)">Independent seeded replications. Keep the same count for comparisons; one run does not establish statistical significance.</InfoPopover>
            </label>
            <input
              id="des-sim-reps"
              type="number"
              min="1"
              max="20"
              value={simReps}
              onChange={(e) => setSimReps(e.target.value)}
              className="w-20 rounded border border-[#2A3240] bg-[#090B10] px-2 py-1 font-mono text-xs text-[#F1F5F9]"
            />
          </div>
          <span className="text-[11px] text-[#8B95A7]">
            For Chaos failure injection, open{" "}
            <Link to={`/projects/${projectId}?arch=${activeVersionId}`} className="underline text-[#66E3C4]">
              Mission Control
            </Link>
            .
          </span>
        </div>
      )}

      {guideOpen && (
        <Modal title="About this Designer" onClose={() => setGuideOpen(false)}>
          <div className="text-xs space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold text-[#F1F5F9]">About this Designer — 7 Components &amp; Rules</h2>
            <button
              type="button"
              onClick={() => setGuideOpen(false)}
              className="text-[11px] text-[#8B95A7] hover:text-[#F1F5F9]"
            >
              Close
            </button>
          </div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {Object.values(COMPONENT_HELP).map((comp) => (
              <div key={comp.type} className="rounded border border-[#2A3240] bg-[#141923] p-2">
                <div className="font-medium text-[#66E3C4]">{comp.title}</div>
                <p className="mt-0.5 text-[11px] text-[#CBD5E1]">{comp.summary}</p>
                <p className="mt-1 font-mono text-[10px] text-[#8B95A7]">
                  Targets: {comp.allowedTargets.length ? comp.allowedTargets.join(", ") : "Terminal tier"}
                </p>
              </div>
            ))}
          </div>
          <div className="grid gap-2 sm:grid-cols-3">
            {DESIGNER_CONCEPTS_HELP.map((c) => (
              <div key={c.key} className="rounded border border-[#2A3240] bg-[#141923] p-2">
                <div className="font-medium text-[#F1F5F9]">{c.label}</div>
                <p className="mt-0.5 text-[11px] text-[#8B95A7]">{c.details}</p>
              </div>
            ))}
          </div>
          </div>
        </Modal>
      )}

      {/* Main 3-Pane Designer */}
      <div className="flex flex-1 min-h-0">
        {/* Left Component Library */}
        <aside
          aria-label="Infrastructure component library"
          className="hidden md:flex w-60 shrink-0 flex-col border-r border-[#2A3240] bg-[#141923]"
        >
          <div className="border-b border-[#2A3240] p-3">
            <div className="flex items-center gap-2 rounded border border-[#2A3240] bg-[#090B10] px-2.5 py-1.5">
              <Search className="h-3.5 w-3.5 text-[#8B95A7]" strokeWidth={1.5} />
              <input
                type="text"
                value={libraryQuery}
                onChange={(e) => setLibraryQuery(e.target.value)}
                placeholder="Filter components..."
                aria-label="Filter components"
                className="w-full bg-transparent text-xs text-[#F1F5F9] placeholder:text-[#8B95A7] focus:outline-none"
              />
            </div>
          </div>
          <div className="flex-1 overflow-y-auto p-2 space-y-1">
            {filteredCatalog.map((item) => (
              <button
                key={item.type}
                type="button"
                draggable
                onDragStart={(e) => e.dataTransfer.setData("application/stratum-node", item.type)}
                onClick={() => addComponent(item.type)}
                className="w-full rounded border border-transparent bg-[#090B10]/60 p-2.5 text-left hover:border-[#2A3240] hover:bg-[#1B2230] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#66E3C4]"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-[#F1F5F9]">{item.label}</span>
                  <span
                    className={`font-mono text-[9px] uppercase ${
                      item.executableNow ? "text-[#66E3C4]" : "text-[#818CF8]"
                    }`}
                  >
                    {item.executableNow ? "Sim" : "P5"}
                  </span>
                </div>
                <p className="mt-0.5 text-[11px] leading-snug text-[#8B95A7]">
                  {item.description}
                </p>
              </button>
            ))}
          </div>
        </aside>

        {/* Center React Flow Canvas */}
        <div
          className="flex-1 relative min-h-[420px]"
          onDragOver={(e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
          }}
          onDrop={onDrop}
        >
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onNodesDelete={() => pushHistory(nodes, edges)}
            onEdgesDelete={() => pushHistory(nodes, edges)}
            onConnect={onConnect}
            onNodeClick={(_, node) => {
              setSelectedNodeId(node.id);
              setSelectedEdgeId(null);
            }}
            onEdgeClick={(_, edge) => {
              setSelectedEdgeId(edge.id);
              setSelectedNodeId(null);
            }}
            onPaneClick={() => {
              setSelectedNodeId(null);
              setSelectedEdgeId(null);
            }}
            fitView
          >
            <Background variant={BackgroundVariant.Dots} gap={20} size={1} color="#2A3240" />
            <Controls />
            <MiniMap
              nodeColor={(n) =>
                (n.data as { componentType?: ComponentType })?.componentType === "traffic_source" ||
                (n.data as { componentType?: ComponentType })?.componentType === "app_server" ||
                (n.data as { componentType?: ComponentType })?.componentType === "database"
                  ? "#66E3C4"
                  : "#818CF8"
              }
              maskColor="rgba(9, 11, 16, 0.75)"
            />
          </ReactFlow>
        </div>

        {/* Right Inspector */}
        <div id="designer-inspector" className="workspace-inspector max-md:fixed max-md:inset-y-12 max-md:right-0 max-md:z-30 max-md:shadow-2xl" hidden={!inspectorOpen} inert={!inspectorOpen}>
          <InspectorPanel
            selectedNode={selectedNode}
            selectedEdge={selectedEdge}
            onUpdateNode={(id, patch) => {
              setDirty(true);
              setNodes((nds) =>
                nds.map((n) =>
                  n.id === id
                    ? {
                        ...n,
                        data: {
                          ...n.data,
                          label: patch.label ?? n.data.label,
                          config: patch.config ?? n.data.config,
                        },
                      }
                    : n
                )
              );
            }}
            onDuplicateNode={(id) => {
              const target = nodes.find((n) => n.id === id);
              if (!target) return;
              addComponent(target.data.componentType, {
                x: target.position.x + 40,
                y: target.position.y + 40,
              });
            }}
            onDeleteNode={(id) => {
              pushHistory(nodes, edges);
              setNodes((nds) => nds.filter((n) => n.id !== id));
              setEdges((eds) => eds.filter((e) => e.source !== id && e.target !== id));
              setSelectedNodeId(null);
            }}
            onUpdateEdgeKind={(id, kind) => {
              setDirty(true);
              setEdges((eds) =>
                eds.map((e) => (e.id === id ? styleEdge({ ...e, data: { kind } }) : e))
              );
            }}
            onDeleteEdge={(id) => {
              pushHistory(nodes, edges);
              setEdges((eds) => eds.filter((e) => e.id !== id));
              setSelectedEdgeId(null);
            }}
            onClose={() => { setInspectorOpen(false); inspectorToggleRef.current?.focus(); }}
          />
        </div>
      </div>

      {/* Bottom Validation Bar */}
      <div className="border-t border-[#2A3240] bg-[#141923] px-4 py-2">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={() => setValidationOpen((v) => !v)}
            className="flex items-center gap-2 text-xs font-medium text-[#F1F5F9]"
          >
            {validation.isExecutableSlice ? (
              <CheckCircle2 className="h-3.5 w-3.5 text-[#34D399]" strokeWidth={1.5} />
            ) : (
              <AlertTriangle className="h-3.5 w-3.5 text-[#FBBF24]" strokeWidth={1.5} />
            )}
            <span>
              {validation.isExecutableSlice
                ? "Executable Topology Ready"
                : `${validation.issues.filter((i) => i.severity === "error").length} Validation Error(s)`}
            </span>
          </button>
          <span className="font-mono text-[11px] text-[#8B95A7] tabular-nums">
            {nodes.length} nodes · {edges.length} edges
          </span>
        </div>
        <AnimatePresence>
          {validationOpen && validation.issues.length > 0 && (
            <m.ul
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              transition={STRATUM_TRANSITIONS.micro}
              className="mt-2 space-y-1 max-h-24 overflow-y-auto"
            >
              {validation.issues.map((issue, idx) => (
                <li key={idx} className="text-xs flex items-center gap-2">
                  <span
                    className={`font-mono text-[10px] uppercase ${
                      issue.severity === "error" ? "text-[#F87171]" : "text-[#FBBF24]"
                    }`}
                  >
                    {issue.severity}
                  </span>
                  {issue.nodeId ? (
                    <button
                      type="button"
                      onClick={() => setSelectedNodeId(issue.nodeId!)}
                      className="text-left text-[#8B95A7] hover:text-[#F1F5F9] underline"
                    >
                      {issue.message}
                    </button>
                  ) : (
                    <span className="text-[#8B95A7]">{issue.message}</span>
                  )}
                </li>
              ))}
            </m.ul>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}

export function ArchitectureDesignerPage() {
  return (
    <ReactFlowProvider>
      <DesignerInner />
    </ReactFlowProvider>
  );
}
