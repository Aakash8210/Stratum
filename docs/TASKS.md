# InfraSim implementation plan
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
- [x] P3-JOB: Durable MongoDB job queue, singleton worker lease/fencing, and isolated child-process worker (`infrasim.worker`).
- [x] P4-UI: Obsidian Engineering design system, Cmd+K command palette, and 7-component React Flow Architecture Designer (templates, undo/redo, JSON I/O, validation, MongoDB version persistence).
- [x] P5-SIM: Full 7-component SimPy simulation engine (load balancer, cache, message queue, background worker, network delays, distributions, observation windows, conservation).
- [ ] P6-VAL: Mathematical validation (M/M/1, M/M/c, Little's Law, replications, confidence intervals) and Performance Analytics dashboard.
- [ ] REVIEW: Independent review; resolve material findings; record actual evidence.
## Binding interface for Phase 1
API prefix /api/v1. Project: {id: string UUID, name: string 1..120 trimmed, description: string <=2000, createdAt: ISO UTC, updatedAt: ISO UTC}. POST /projects body {name, description?} -> project 201; GET /projects?limit=50&offset=0 -> {items: Project[],total:number,limit:number,offset:number}; GET /projects/{id} -> project; PATCH /projects/{id} body {name} -> project; DELETE ->204. Missing valid IDs404; malformed UUID422. GET /health/live -> {status:"ok"}; GET /health/ready -> {status:"ready",database:"connected"} or503. Errors {error:{code,message,details?}}. Frontend proxies /api and /health to 127.0.0.1:8000; dev port5173. Phase1 architecture route is honest empty/unavailable state, no fabricated graph or simulation output.
## Execution ledger
- 2026-12-02: Empty workspace; macOS arm64, Node24.20/npm11.19, system Python3.9 plus Homebrew Python3.14, MongoDB8.0.38 installed, Docker Compose5.5.1 installed but daemon not running; uv absent.
- Ruling: use a project-local uv bootstrap and managed Python3.12, keeping global Python untouched. Use existing local mongod on dedicated loopback port27018 for verification without disturbing other databases. Docker config will be validated; runtime verification uses native Mongo if Docker remains unavailable.
- Ruling: new isolated InfraSim directory has no existing repository to protect. Work directly here; no application code existed to overwrite.
