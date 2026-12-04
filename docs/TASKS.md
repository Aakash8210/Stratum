# STRATUM implementation plan
Status: authorized documentation, Phase 1 and initial Phase 2 only. MongoDB supersedes the earlier database proposal.
## Current tasks
- [x] P0-DOC: Finalize six primary documents and root instructions against approved design.
- [x] P1-ENV: Inspect tools, initialize locks and local development configuration.
- [x] P1-API: FastAPI/PyMongo project CRUD, validators/indexes, readiness, errors, tests.
- [x] P1-UI: React/Vite professional shell, routes, themes and real project CRUD.
- [ ] P1-OPS: Compose, environment example, startup documentation and live verification.
- [x] P1-GATE: Build/type/lint/unit/integration/persistence/browser verification.
- [x] P2-SIM: Pure typed SimPy source/app/database vertical slice using test-first deterministic scenarios.
- [x] P2-GATE: Conservation, capacities, queues, horizon and reproducibility tests.
- [x] P3-ARCH: Immutable architecture & scenario version persistence (`architecture_versions`, `scenario_versions`).
- [x] P3-EXP: Immutable experiment snapshots & simulation results persistence (`experiments`, `simulation_results`).
- [x] P3-JOB: Durable MongoDB job queue, singleton worker lease/fencing, and isolated child-process worker (`stratum.worker`).
- [x] P4-UI: Obsidian Engineering design system, Cmd+K command palette, and 7-component React Flow Architecture Designer (templates, undo/redo, JSON I/O, validation, MongoDB version persistence).
- [x] P5-SIM: Full 7-component SimPy simulation engine (load balancer, cache, message queue, background worker, network delays, distributions, observation windows, conservation).
- [x] P6-VAL: Mathematical validation (M/M/1, M/M/c, Little's Law, replications, confidence intervals) and Performance Analytics dashboard (Recharts, heatmaps, playback).
- [x] P7-FAIL: Scheduled infrastructure failures, network degradation, recovery, and reliability analysis.
- [x] P8-COST: Transparent cost estimation (Decimal arithmetic, 730h/mo) and explainable bottleneck detection.
- [x] P9-ML: Bounded-domain ML performance prediction (dataset generation, group-aware split, baseline vs. RF/GB evaluation, eligibility checks).
- [x] P10-OPT: Constraint-aware bounded architecture optimization with multi-seed simulation validation.
- [x] P11-REP: Architecture/scenario comparisons and JSON/CSV/HTML report exports.
- [x] P12-HARDEN: Integration & production hardening (security headers, artifact path bounds, Phase 10 1,000-sample P95 validation, cancellation/lease tests, benchmarks, accessibility, Unslop visual review).
- [x] P13-ACCEPT: Final packaging & acceptance (one-command `start-local.sh`, `health-check.sh`, `.env.example`, `README.md`, `ACCEPTANCE_AND_VIVA.md`, `compose.yaml` validation, full E2E acceptance).
- [x] P13-FIX: Root `./start.sh` & `./stop.sh`, standardized `27018`/`stratum` + Compass access, isolated `compose.yaml` (`ml_artifacts`, port `27019`), and live `ml_predictions`/`reports` persistence verification.
- [x] REBRAND-STRATUM: Rebranded all user-facing UI, custom layered SVG `StratumMark`/favicon, exported reports, startup/shutdown scripts, README, PRD, ARCHITECTURE, DESIGN, RULES, and ACCEPTANCE_AND_VIVA to STRATUM while preserving `stratum` DB, `stratum` package, and historical records.
- [x] P14-AUTH: Clerk React (`@clerk/react@6.20.0` + `@clerk/themes@2.4.57`) + FastAPI JWT authentication, `ownerId` multi-user isolation across all collections/artifacts, per-user rate/storage/job quotas, personal dashboard, and `scripts/claim_legacy_data.py`.
- [x] P14-LIVE: Completed live Clerk authentication acceptance across two real accounts, session restoration across browser/app restart (`./stop.sh` -> `./start.sh`), Phase 15 draft autosave/recovery, logout access removal, invalid-token `401` rejection, and cross-user isolation.
- [x] P15.1-AUDIT: Pre-deployment security hardening (`main.py` CSP/COOP/Permissions-Policy/`Cache-Control: no-store`, atomic MongoDB `quota_counters` reservation with crash-recovery TTL & reconciliation via `atomic_quota_reservation`, ML `artifactPath` redaction + SHA-256 verified deserialization, HTML report CSP + XSS/CSV escaping) and Signature UX upgrade (Live Infrastructure Topology with aggregated `req/bucket` labels, Infrastructure X-Ray, Chaos Control Center, Engineering Insights, Interactive Sandbox).
- [x] P16-USERS: Dedicated self-hosted MongoDB `users` collection (`_id`, unique `clerkUserId`, `name`, `email`, `profileImageUrl`, `status`, `createdAt`, `lastLoginAt`, `$jsonSchema` `additionalProperties: False`), Clerk Backend API profile sync (`CLERK_SECRET_KEY` server-side + `backfill_clerk_users` + 5-min/session `user_sync_cache` separating `lastLoginAt` from ordinary API activity), status enforcement, Svix-verified Clerk webhook (`POST /api/v1/webhooks/clerk`), safe owner backfill (`sync_existing_owners_to_users`), and regression tests (`test_users_collection.py`).
- [x] P16.1-OBS2: Obsidian Engineering 2.0 motion & architecture upgrade (`motion` `LazyMotion` + `MotionConfig reducedMotion="user"`, `React.lazy` route splitting reducing entry JS from `1,279.12 kB` / `368.82 kB` gzip to `546.50 kB` / `167.38 kB` gzip, `WorkspaceSkeleton` Clerk boot fallback, `Layout`/`CommandPalette`/`PlaybackHeatmapCanvas`/`CostBottleneckPanel` `layoutId` & `AnimatePresence` transitions, `InfraNodeCard` tactile polish). Authenticated visual inspection completed across Projects, Designer, Mission Control, ML, Optimization, Reports, and `Cmd+K` at `1920x1080`, `1440x900`, `1280x800`, `390x844`, and `360x800` with `0` horizontal overflow and `0` errors after fixing mobile header and Designer inspector/toolbar responsiveness.
- [ ] DOCKER-RUNTIME: **BLOCKED** — `docker compose config --quiet` validated, but Docker daemon is unavailable locally so container runtime verification remains blocked.
- [x] P15-UX: Public STRATUM landing page (`LandingPage.tsx`) with interactive SimPy scenario explorer, guided onboarding starter templates (`ProjectsPage.tsx`), search/sorting/continue-working dashboard (`GET /api/v1/dashboard/summary`), and debounced architecture draft autosave with optimistic revision conflict detection (`draft_routes.py`, `ArchitectureDesignerPage.tsx`).
- [x] REVIEW: Independent review; resolve material findings; record actual evidence. (Docker runtime verification remains pending — Docker daemon unavailable locally; native MongoDB 8.0 on port 27018 verified.)
## Binding interface for Phase 1
API prefix /api/v1. Project: {id: string UUID, name: string 1..120 trimmed, description: string <=2000, createdAt: ISO UTC, updatedAt: ISO UTC}. POST /projects body {name, description?} -> project 201; GET /projects?limit=50&offset=0 -> {items: Project[],total:number,limit:number,offset:number}; GET /projects/{id} -> project; PATCH /projects/{id} body {name} -> project; DELETE ->204. Missing valid IDs404; malformed UUID422. GET /health/live -> {status:"ok"}; GET /health/ready -> {status:"ready",database:"connected"} or503. Errors {error:{code,message,details?}}. Frontend proxies /api and /health to 127.0.0.1:8000; dev port5173. Phase1 architecture route is honest empty/unavailable state, no fabricated graph or simulation output.
## Execution ledger
- 2026-12-02: Empty workspace; macOS arm64, Node24.20/npm11.19, system Python3.9 plus Homebrew Python3.14, MongoDB8.0.38 installed, Docker Compose5.5.1 installed but daemon not running; uv absent.
- Ruling: use a project-local uv bootstrap and managed Python3.12, keeping global Python untouched. Use existing local mongod on dedicated loopback port27018 for verification without disturbing other databases. Docker config will be validated; runtime verification uses native Mongo if Docker remains unavailable.
- Ruling: new isolated STRATUM directory has no existing repository to protect. Work directly here; no application code existed to overwrite.

- [x] P17-LANDING: User-approved first phase of visual audit: accessible motion foundations and Load / Failure / Recovery landing story. Verified typecheck/build, 11 frontend tests and desktop/mobile browser review.
- [ ] P17-WORKSPACE: Authenticated workspace visual/motion improvements remain separate follow-up scope.
