import { useId, useState } from "react";
import { AnimatePresence, m } from "motion/react";
import { STRATUM_TRANSITIONS, fadeUpProps } from "../../styles/motion";
import { useAmbientMotion } from "./useAmbientMotion";
import "./landing.css";
import { Activity, ArrowRight, Layers, ArrowUpRight } from "lucide-react";

type XRayOverlay = "utilization" | "queue" | "latency" | "bottlenecks";

interface SandboxNode {
  id: string;
  label: string;
  role: string;
  x: number;
  y: number;
  utilizationPct: number;
  queueDepth: number;
  latencyMs: number;
  status: "healthy" | "saturated" | "outage" | "degraded";
  note: string;
}

interface DemoPreset {
  id: string;
  label: string;
  summary: string;
  outageActive: boolean;
  degradedEdge?: string;
  insight: string;
  metrics: {
    meanLatencyMs: number;
    p95LatencyMs: number;
    throughputRps: number;
    successRatePct: number;
    monthlyCostUsd: number;
  };
  nodes: SandboxNode[];
}

const DEMO_PRESETS: DemoPreset[] = [
  {
    id: "baseline",
    label: "Baseline (2-Slot App)",
    summary: "22 req/s Poisson workload against 2 app slots — queueing saturation builds at the app tier.",
    outageActive: false,
    insight: "App tier occupancy reaches 96%, driving P95 tail latency to 847.4 ms and 22.05% queue rejections.",
    metrics: {
      meanLatencyMs: 676.2,
      p95LatencyMs: 847.4,
      throughputRps: 17.2,
      successRatePct: 77.95,
      monthlyCostUsd: 364.35,
    },
    nodes: [
      { id: "src", label: "Traffic Source", role: "Ingress", x: 30, y: 110, utilizationPct: 35, queueDepth: 0, latencyMs: 1.0, status: "healthy", note: "22.0 req/s Poisson arrivals" },
      { id: "lb", label: "Load Balancer", role: "Routing", x: 210, y: 110, utilizationPct: 24, queueDepth: 1, latencyMs: 2.4, status: "healthy", note: "round_robin · 100 slots" },
      { id: "app", label: "App Server", role: "Compute", x: 390, y: 110, utilizationPct: 96, queueDepth: 12, latencyMs: 412.0, status: "saturated", note: "2 slots · queue full (12/12)" },
      { id: "cache", label: "Cache", role: "Lookup", x: 580, y: 45, utilizationPct: 31, queueDepth: 0, latencyMs: 4.0, status: "healthy", note: "75% hit ratio · 4ms service" },
      { id: "db", label: "Database", role: "Storage", x: 580, y: 175, utilizationPct: 48, queueDepth: 2, latencyMs: 40.0, status: "healthy", note: "4 slots · 40ms service" },
    ],
  },
  {
    id: "scaled",
    label: "Scaled (4-Slot App)",
    summary: "Scaling app capacity from 2 to 4 slots cuts mean latency by 79% and restores 100% success.",
    outageActive: false,
    insight: "Adding 2 app slots (+\$31.68/mo) eliminates queue rejections and cuts mean latency from 676.2 ms to 140.2 ms.",
    metrics: {
      meanLatencyMs: 140.2,
      p95LatencyMs: 215.5,
      throughputRps: 22.07,
      successRatePct: 100.0,
      monthlyCostUsd: 396.03,
    },
    nodes: [
      { id: "src", label: "Traffic Source", role: "Ingress", x: 30, y: 110, utilizationPct: 35, queueDepth: 0, latencyMs: 1.0, status: "healthy", note: "22.0 req/s Poisson arrivals" },
      { id: "lb", label: "Load Balancer", role: "Routing", x: 210, y: 110, utilizationPct: 24, queueDepth: 0, latencyMs: 2.1, status: "healthy", note: "round_robin · 100 slots" },
      { id: "app", label: "App Server", role: "Compute", x: 390, y: 110, utilizationPct: 55, queueDepth: 2, latencyMs: 100.0, status: "healthy", note: "4 slots · q=24 · nominal load" },
      { id: "cache", label: "Cache", role: "Lookup", x: 580, y: 45, utilizationPct: 38, queueDepth: 0, latencyMs: 4.0, status: "healthy", note: "75% hit ratio · 4ms service" },
      { id: "db", label: "Database", role: "Storage", x: 580, y: 175, utilizationPct: 54, queueDepth: 1, latencyMs: 40.0, status: "healthy", note: "4 slots · 40ms service" },
    ],
  },
  {
    id: "outage",
    label: "Chaos: App Outage (5s–9s)",
    summary: "Injecting a 4-second app-tier outage reveals failure propagation, rejections, and recovery time.",
    outageActive: true,
    insight: "During t=5s–9s, downstream cache/db traffic drops to zero while app rejections reduce availability to 72.10%.",
    metrics: {
      meanLatencyMs: 142.8,
      p95LatencyMs: 221.0,
      throughputRps: 15.9,
      successRatePct: 72.1,
      monthlyCostUsd: 396.03,
    },
    nodes: [
      { id: "src", label: "Traffic Source", role: "Ingress", x: 30, y: 110, utilizationPct: 35, queueDepth: 0, latencyMs: 1.0, status: "healthy", note: "22.0 req/s Poisson arrivals" },
      { id: "lb", label: "Load Balancer", role: "Routing", x: 210, y: 110, utilizationPct: 24, queueDepth: 4, latencyMs: 3.2, status: "degraded", note: "Upstream app-1 unreachable 5s–9s" },
      { id: "app", label: "App Server", role: "Compute", x: 390, y: 110, utilizationPct: 0, queueDepth: 0, latencyMs: 0, status: "outage", note: "OUTAGE WINDOW: t=5.0s → 9.0s" },
      { id: "cache", label: "Cache", role: "Lookup", x: 580, y: 45, utilizationPct: 26, queueDepth: 0, latencyMs: 4.0, status: "healthy", note: "Idle during app outage window" },
      { id: "db", label: "Database", role: "Storage", x: 580, y: 175, utilizationPct: 36, queueDepth: 0, latencyMs: 40.0, status: "healthy", note: "Idle during app outage window" },
    ],
  },
  {
    id: "degraded",
    label: "Chaos: Link Degradation",
    summary: "Injecting +120ms latency and 15% packet drop on App → DB stresses timeouts and tail latency.",
    outageActive: false,
    degradedEdge: "app-db",
    insight: "App → DB link degradation inflates P95 latency to 418.0 ms and drops success rate to 85.40%.",
    metrics: {
      meanLatencyMs: 264.5,
      p95LatencyMs: 418.0,
      throughputRps: 18.78,
      successRatePct: 85.4,
      monthlyCostUsd: 396.03,
    },
    nodes: [
      { id: "src", label: "Traffic Source", role: "Ingress", x: 30, y: 110, utilizationPct: 35, queueDepth: 0, latencyMs: 1.0, status: "healthy", note: "22.0 req/s Poisson arrivals" },
      { id: "lb", label: "Load Balancer", role: "Routing", x: 210, y: 110, utilizationPct: 24, queueDepth: 1, latencyMs: 2.4, status: "healthy", note: "round_robin · 100 slots" },
      { id: "app", label: "App Server", role: "Compute", x: 390, y: 110, utilizationPct: 79, queueDepth: 8, latencyMs: 215.0, status: "degraded", note: "Threads held waiting on DB link" },
      { id: "cache", label: "Cache", role: "Lookup", x: 580, y: 45, utilizationPct: 38, queueDepth: 0, latencyMs: 4.0, status: "healthy", note: "75% hit ratio unaffected" },
      { id: "db", label: "Database", role: "Storage", x: 580, y: 175, utilizationPct: 44, queueDepth: 1, latencyMs: 160.0, status: "degraded", note: "+120ms link delay · 15% drop" },
    ],
  },
];

const EDGES = [
  { id: "src-lb", from: "src", to: "lb", path: "M 162 142 L 210 142" },
  { id: "lb-app", from: "lb", to: "app", path: "M 342 142 L 390 142" },
  { id: "app-cache", from: "app", to: "cache", path: "M 522 132 C 550 132, 550 77, 580 77" },
  { id: "app-db", from: "app", to: "db", path: "M 522 152 C 550 152, 550 207, 580 207" },
];

const CAPABILITY_SPECS = [
  { tag: "SIM-01", title: "7-Component Topology Designer", detail: "Traffic Sources, Load Balancers, App Servers, Caches, Databases, Queues, and Workers with immutable versioning and draft autosave." },
  { tag: "VAL-02", title: "Analytical SimPy Verification", detail: "Discrete-event engine validated against M/M/1, M/M/c (Erlang C), and Little's Law with warmup exclusion and strict conservation." },
  { tag: "CHAOS-03", title: "Failure & Degradation Playback", detail: "Scheduled component outages and network link degradation with per-bucket utilization, queue, and outage replay." },
  { tag: "COST-04", title: "Decimal128 Cost Attribution", detail: "730h/month provider-neutral pricing catalogs with per-component provisioned vs. usage breakdown and unit request cost." },
  { tag: "ML-05", title: "Bounded Surrogate Predictions", detail: "Group-aware scikit-learn models with domain abstention and R² >= 0.50 target gating." },
  { tag: "OPT-06", title: "Multi-Seed Optimization", detail: "Two-stage screening and fresh-seed validation requiring >=1,000 P95 samples/replication and 95% CI satisfaction." },
];

function statusColor(status: SandboxNode["status"]): string {
  if (status === "outage" || status === "saturated") return "#F87171";
  if (status === "degraded") return "#FBBF24";
  return "#66E3C4";
}

function xrayReadout(node: SandboxNode, xray: XRayOverlay): { text: string; color: string } {
  if (node.status === "outage") return { text: "OUTAGE", color: "#F87171" };
  if (xray === "queue") {
    return {
      text: `q=${node.queueDepth}`,
      color: node.queueDepth >= 8 ? "#F87171" : node.queueDepth >= 3 ? "#FBBF24" : "#66E3C4",
    };
  }
  if (xray === "latency") {
    return {
      text: `${node.latencyMs.toFixed(0)} ms`,
      color: node.latencyMs >= 200 ? "#F87171" : node.latencyMs >= 80 ? "#FBBF24" : "#66E3C4",
    };
  }
  if (xray === "bottlenecks") {
    return {
      text: node.status === "saturated" ? "CRITICAL" : node.status === "degraded" ? "WARNING" : "NOMINAL",
      color: statusColor(node.status),
    };
  }
  return {
    text: `${node.utilizationPct}%`,
    color: node.utilizationPct >= 85 ? "#F87171" : node.utilizationPct >= 65 ? "#FBBF24" : "#66E3C4",
  };
}

interface LandingPageProps {
  onSignIn?: () => void;
  onSignUp?: () => void;
}

const STORY = [
  { id: "baseline", number: "01", name: "Load", caption: "Find the pressure point", title: "Every system has a breaking point.", detail: "Follow the queue as a two-slot app tier reaches saturation." },
  { id: "outage", number: "02", name: "Failure", caption: "Trace the impact", title: "One outage. A system-wide consequence.", detail: "Inspect how an app outage affects downstream traffic and availability." },
  { id: "scaled", number: "03", name: "Recovery", caption: "Explore a healthier configuration", title: "More headroom. A measurable difference.", detail: "Compare the healthy four-slot configuration. This is a separate snapshot, not a replay of recovery." },
];

export function LandingPage({ onSignIn, onSignUp }: LandingPageProps) {
  const [presetId, setPresetId] = useState("baseline");
  const [selectedNodeId, setSelectedNodeId] = useState("app");
  const [xray, setXray] = useState<XRayOverlay>("utilization");
  const [liveFlow, setLiveFlow] = useState(true);
  const { ref: diagramRef, motionAllowed, reducedMotion } = useAmbientMotion();
  const graphicId = useId().replace(/:/g, "");
  const preset = DEMO_PRESETS.find(p => p.id === presetId) ?? DEMO_PRESETS[0];
  const activeNode = preset.nodes.find(n => n.id === selectedNodeId) ?? preset.nodes[2];
  const story = STORY.find(s => s.id === presetId);
  const flowOn = liveFlow && !reducedMotion;
  const metrics = [
    { label: "Mean latency", value: `${preset.metrics.meanLatencyMs.toFixed(1)} ms` },
    { label: "P95 latency", value: `${preset.metrics.p95LatencyMs.toFixed(1)} ms` },
    { label: "Throughput", value: `${preset.metrics.throughputRps.toFixed(2)} req/s` },
    { label: "Success rate", value: `${preset.metrics.successRatePct.toFixed(2)}%` },
    { label: "Modeled monthly cost", value: `$${preset.metrics.monthlyCostUsd.toFixed(2)}` },
  ];

  return (
    <div className="stratum-landing">
      <a className="landing-skip" href="#infrastructure-lab">Skip to interactive sandbox</a>
      <div className="landing-shell">
        <header className="landing-masthead">
          <a className="landing-brand" href="#"><Layers size={23} aria-hidden="true" />STRATUM</a>
          <span className="landing-eyebrow landing-masthead-note">Infrastructure intelligence / local-first</span>
          {onSignIn && <button className="landing-text-button" onClick={onSignIn}>Open workspace <ArrowUpRight size={15} aria-hidden="true" /></button>}
        </header>
        <main>
          <section className="landing-hero" aria-labelledby="landing-title">
            <m.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={STRATUM_TRANSITIONS.panel}
            >
              <p className="landing-eyebrow"><span className="landing-status-dot" /> THE INFRASTRUCTURE WORKBENCH</p>
              <h1 id="landing-title">Design. Simulate. Optimize.<br /><span>Before you deploy.</span></h1>
              <p className="landing-lede">See where your architecture bends. Understand where it breaks. Make the next decision with evidence.</p>
              <div className="landing-actions">
                {onSignIn && <button className="landing-primary" onClick={onSignIn}>Sign in to Workspace <ArrowRight size={16} aria-hidden="true" /></button>}
                {onSignUp && <button className="landing-secondary" onClick={onSignUp}>Create Account</button>}
              </div>
            </m.div>
            <m.aside
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ ...STRATUM_TRANSITIONS.panel, delay: 0.08 }}
              className="landing-principle"
              aria-label="Engineering principles"
            >
              <span className="landing-eyebrow">BUILT FOR THE WHAT-IF</span>
              <p>Real simulation.<br />No infrastructure to provision.</p>
              <span>SimPy discrete events · Reproducible seeds<br />Transparent, modeled costs</span>
            </m.aside>
          </section>

          <section id="infrastructure-lab" tabIndex={-1} className="landing-lab" aria-label="Interactive Sandbox">
            <div className="landing-lab-heading">
              <div><p className="landing-eyebrow">01 / EXPLORE THE SYSTEM</p><h2>Small changes. System-wide effects.</h2></div>
              <span className="landing-snapshot">Seeded SimPy snapshots · illustrative flow</span>
            </div>
            <div className="landing-story" role="group" aria-label="Infrastructure story">
              {STORY.map(step => <button type="button" key={step.id} aria-label={`${step.number} ${step.name}: ${step.caption}`} aria-pressed={presetId === step.id} onClick={() => setPresetId(step.id)}>
                <span className="landing-step-number">{step.number}</span><span><strong>{step.name}</strong><small>{step.caption}</small></span><ArrowUpRight size={17} aria-hidden="true" />
              </button>)}
            </div>
            <div className="landing-lab-body">
              <div className="landing-toolbar">
                <div className="landing-overlays" role="group" aria-label="Infrastructure X-Ray">
                  {(["utilization", "queue", "latency", "bottlenecks"] as const).map(mode => <button type="button" key={mode} aria-pressed={xray === mode} onClick={() => setXray(mode)}>{mode === "utilization" ? "X-Ray: Util" : mode.charAt(0).toUpperCase() + mode.slice(1)}</button>)}
                </div>
                <button type="button" className="landing-flow" aria-pressed={flowOn} disabled={reducedMotion} onClick={() => setLiveFlow(v => !v)}><Activity size={14} aria-hidden="true" />{reducedMotion ? "Reduced motion" : `Traffic Flow ${flowOn ? "On" : "Off"}`}</button>
              </div>
              <div className="landing-diagram" ref={diagramRef}>
                <div className="landing-diagram-meta"><span>INGRESS → ROUTING → COMPUTE → STORAGE</span><span>ILLUSTRATIVE / NOT LIVE TELEMETRY</span></div>
                <svg viewBox="0 0 740 260" role="group" aria-label="Interactive infrastructure topology diagram">
                  <defs>
                    <pattern id={`${graphicId}-grid`} width="20" height="20" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="0.8" fill="#25303C" /></pattern>
                    <marker id={`${graphicId}-arrow`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="context-stroke" /></marker>
                  </defs>
                  <rect width="740" height="260" fill={`url(#${graphicId}-grid)`} />
                  {EDGES.map(edge => {
                    const blocked = preset.outageActive && (edge.from === "app" || edge.to === "app");
                    const degraded = preset.degradedEdge === edge.id;
                    const stroke = blocked ? "#F87171" : degraded ? "#FBBF24" : "#66E3C4";
                    return <g key={edge.id} aria-hidden="true">
                      <path d={edge.path} fill="none" stroke={stroke} strokeOpacity={blocked ? 0.5 : 0.75} strokeWidth={degraded ? 2.2 : 1.6} strokeDasharray={blocked || degraded ? "5 4" : undefined} markerEnd={`url(#${graphicId}-arrow)`} />
                      {liveFlow && motionAllowed && !blocked && <circle r="3" fill={stroke}><animateMotion dur={degraded ? "2.4s" : "1.2s"} repeatCount="indefinite" path={edge.path} /></circle>}
                    </g>;
                  })}
                  {preset.nodes.map(node => {
                    const selected = activeNode.id === node.id;
                    const badge = xrayReadout(node, xray);
                    return <g key={node.id} transform={`translate(${node.x}, ${node.y})`} role="button" tabIndex={0} aria-label={`Inspect ${node.label}: ${node.status}, ${badge.text}`} aria-pressed={selected} className="landing-node" onClick={() => setSelectedNodeId(node.id)} onKeyDown={event => {
                      if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setSelectedNodeId(node.id); }
                    }}>
                      <rect className="landing-node-body" width="132" height="64" rx="6" fill={node.status === "outage" ? "#261216" : "#141923"} stroke={selected ? "#66E3C4" : badge.color} strokeWidth={selected ? 2 : 1} />
                      <text x="10" y="18" fill="#A6B1C2" fontSize="9" fontFamily="monospace">{node.role.toUpperCase()}</text>
                      <text x="10" y="36" fill="#F1F5F9" fontSize="11.5" fontWeight="600">{node.label}</text>
                      <text x="10" y="51" fill={badge.color} fontSize="10.5" fontFamily="monospace">{badge.text}</text>
                      <rect x="10" y="57" width="112" height="2" rx="1" fill="#1E2633" />
                      <rect
                        x="10"
                        y="57"
                        width={Math.max(4, Math.min(112, Math.round((node.utilizationPct / 100) * 112)))}
                        height="2"
                        rx="1"
                        fill={badge.color}
                      />
                    </g>;
                  })}
                </svg>
                <div className="landing-node-list" role="group" aria-label="Select a component">
                  {preset.nodes.map(node => <button type="button" key={node.id} aria-pressed={selectedNodeId === node.id} onClick={() => setSelectedNodeId(node.id)}>{node.label}<span>{xrayReadout(node, xray).text}</span></button>)}
                </div>
                <div className="landing-node-detail" role="status" aria-live="polite"><span className="landing-eyebrow">INSPECTING / {activeNode.label}</span><span>{activeNode.note}</span></div>
              </div>
              <AnimatePresence mode="wait">
                <m.div
                  key={preset.id}
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={STRATUM_TRANSITIONS.micro}
                  className="landing-results"
                >
                  <div className="landing-insight">
                    <span className="landing-eyebrow">{story ? `${story.number} / ${story.name}` : "04 / LINK DEGRADATION"}</span>
                    <h3>{story?.title ?? "A slower link changes the whole picture."}</h3>
                    <p>{preset.insight}</p>
                    <small>{story?.detail ?? preset.summary}</small>
                  </div>
                  <dl className="landing-metrics">
                    {metrics.map(metric => <div key={metric.label}><dt>{metric.label}</dt><dd>{metric.value}</dd></div>)}
                  </dl>
                </m.div>
              </AnimatePresence>
              <details className="landing-presets"><summary>All scenarios & snapshot details</summary>
                <div className="landing-preset-buttons">{DEMO_PRESETS.map(p => <button type="button" key={p.id} aria-pressed={preset.id === p.id} onClick={() => setPresetId(p.id)}>{p.label}</button>)}</div>
                <p>These are preconfigured snapshots, not simulations running in your browser. Animated dots illustrate direction, not individual requests. Monthly costs are hypothetical modeled estimates. Sign in to run custom simulations.</p>
              </details>
            </div>
          </section>

          <m.section {...fadeUpProps} className="landing-guarantees" aria-labelledby="guarantees-title">
            <div className="landing-section-heading"><div><p className="landing-eyebrow">02 / THE ENGINEERING BENEATH</p><h2 id="guarantees-title">Evidence, all the way down.</h2></div><p>From the first queue to the final decision.<br />Local execution. Inspectable assumptions.</p></div>
            <div className="landing-spec-grid">{CAPABILITY_SPECS.map(spec => <article key={spec.tag}><span className="landing-eyebrow">{spec.tag}</span><div><h3>{spec.title}</h3><p>{spec.detail}</p></div></article>)}</div>
          </m.section>
        </main>
        <footer className="landing-footer"><span>STRATUM / Obsidian Engineering</span><span>Design with intent. Validate with evidence.</span></footer>
      </div>
    </div>
  );
}
