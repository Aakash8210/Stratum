# STRATUM Design Specification — Obsidian Engineering

## 1. Visual Identity & Design Tokens
STRATUM uses an original dark-first visual identity named **Obsidian Engineering**: near-black obsidian backgrounds, layered graphite surfaces, restrained electric mint (`#66E3C4`) and secondary indigo (`#818CF8`) accents, crisp neutral typography, and thin structural borders.

| Token | Hex | Role |
|---|---|---|
| `--bg-canvas` | `#090B10` | Primary application & canvas background |
| `--bg-surface` | `#141923` | Panels, sidebars, toolbars, node cards |
| `--bg-elevated` | `#1B2230` | Active navigation, hover surfaces, secondary buttons |
| `--border-structural` | `#2A3240` | Hairline 1px borders and dividers |
| `--text-primary` | `#F1F5F9` | Primary headings, labels, values |
| `--text-secondary` | `#8B95A7` | Descriptions, units, muted metadata |
| `--accent-mint` | `#66E3C4` | Primary action buttons (`#090B10` ink), active node selection, sync edges |
| `--accent-indigo` | `#818CF8` | Async edges, Phase 5 design-only compatibility tags |
| `--status-success` | `#34D399` | Connected/ready/valid states |
| `--status-warning` | `#FBBF24` | Unsaved draft & compatibility warnings |
| `--status-error` | `#F87171` | Validation errors, offline/failed states |

## 2. Typography & Spacing
- **UI Font**: `Geist Variable` (`@fontsource-variable/geist`)
- **Monospace Font**: `Geist Mono Variable` (`@fontsource-variable/geist-mono`) with `tabular-nums` for all metrics, IDs, timestamps, capacities, and latencies.
- **Grid**: 4px spacing rhythm (`p-3`, `p-4`, `gap-2`, `gap-3`). Compact 48px top header maximizing vertical canvas workspace.

## 3. Anti-Slop Rules
- No purple gradients, glowing borders, glassmorphism, decorative emojis, or oversized hero banners.
- No fake runtime metrics, fake activity feeds, or fabricated charts.
- Phase 5 components (`load_balancer`, `cache`, `message_queue`, `background_worker`) display an explicit `Designable · Sim Phase 5` compatibility indicator rather than pretending to execute.

## 4. Application Shell & Command Palette
- Custom layered geometric SVG logomark (`StratumMark`) + compact top bar with `Projects` and `Designer` routes and live MongoDB readiness indicator.
- Global `Cmd+K` / `Ctrl+K` Command Palette (`CommandPalette.tsx`) with keyboard navigation (`ArrowUp`, `ArrowDown`, `Enter`, `Escape`) exposing real navigation, component insertion, canvas fit, save, and simulation actions.

## 5. Architecture Designer (`@xyflow/react`)
- **Left Panel**: Searchable 7-component library supporting both drag-and-drop and click-to-add accessibility.
- **Center Canvas**: Dot-grid background (`#2A3240`), custom `InfraNodeCard` nodes, `Controls`, `MiniMap`, synchronous (`#66E3C4` solid) vs. asynchronous (`#818CF8` dashed) edges with directional markers.
- **Right Panel**: Collapsible `InspectorPanel` for editing node names, typed numeric parameters with explicit units, edge sync/async semantics, duplication, and deletion.
- **Top Toolbar**: Version selector, unsaved indicator, templates (`Vertical Slice`, `7-Component Cloud`), bounded Undo/Redo (`MAX_HISTORY = 30`), JSON import/export, Save Version, and Simulate.
- **Bottom Bar**: Collapsible live validation panel linking errors/warnings directly to nodes.

## 6. Motion, Accessibility & Browser Verification
- Fast CSS color/border transitions; full `prefers-reduced-motion: reduce` support.
- Visible `#66E3C4` focus rings, semantic `<aside>` / `<nav>` / `role="dialog"` / `role="alert"` landmarks, and click-to-add alternatives to drag-and-drop.
- Target desktop resolutions: `1440x900`, `1280x800`, and `1920x1080`. Browser visual verification requires Chrome remote debugging (`DevToolsActivePort`) or Playwright.

## 7. Signature Engineering Experiences (Phase 15.1 & Obsidian Engineering 2.0)
- **Interactive Sandbox (`LandingPage.tsx`)**: Seeded SimPy topology explorer with trace-driven SVG request motion, node utilization micro-bars, Infrastructure X-Ray toggles (`Util`, `Queue`, `Latency`, `Bottlenecks`), Chaos scenario switching (`AnimatePresence` insights), `whileInView` specification matrix, and a 2-column Obsidian specification matrix without decorative card clutter.
- **Global Motion System (`styles/motion.ts`, `main.tsx`, `App.tsx`)**: `motion` (`LazyMotion` + `domAnimation`, MIT, React 19) wrapped in `<MotionConfig reducedMotion="user">`, route-level `React.lazy` code splitting + `WorkspaceSkeleton` fallback, `layoutId` shared-element nav pills (`Layout.tsx`), and `AnimatePresence` + `layoutId` active-row `CommandPalette`.
- **Immersive Architecture Designer (`InfraNode.tsx`, `ArchitectureDesignerPage.tsx`)**: Node enter scale (`0.96 -> 1`), handle hover scale, top status hairline, and fluid `AnimatePresence` validation drawer transitions preserving React Flow drag accuracy, undo/redo, and autosave.
- **Simulation Mission Control (`PlaybackHeatmapCanvas.tsx`, `ProjectWorkspacePage.tsx`, `CostBottleneckPanel.tsx`)**: Aggregated `req/bucket` edge flow animation, `layoutId` X-Ray & Engineering Insights pills, clickable Chaos Playback jump controls, and Chaos Control Center presets.

## Approved landing refinement (2026-12-04)
Outcome-led Obsidian landing with Load / Failure / Recovery snapshot navigation, exact existing metrics, responsive fit-to-width topology and mobile node list. Recovery explicitly denotes a separate healthy configuration, not a simulated recovery replay. Native CSS/SVG only, no added dependencies. Keyboard-operable SVG nodes, pressed-state controls, visible focus and polite inspection feedback. Decorative SVG flow is gated by OS reduced motion, viewport intersection, document visibility and manual pause. Snapshot/illustrative-flow and hypothetical cost labeling remain explicit. Protected workspace redesign is outside this first pass.
