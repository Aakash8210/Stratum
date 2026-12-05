# STRATUM

**Cloud Infrastructure Design, Discrete-Event Simulation, and Constraint-Aware Optimization**

*Design. Simulate. Optimize. Before you deploy.*

STRATUM is a local-first engineering workbench that lets you visually design multi-tier cloud architectures, run statistically grounded **SimPy** discrete-event simulations, inject scheduled outages and network degradations, attribute hypothetical **Decimal128** monthly costs, train bounded local **scikit-learn** surrogate models, run multi-seed **constraint-aware optimizations**, and export reproducible engineering reports.

> **Zero-Budget & Simulated-Cost Notice**: STRATUM is a ₹0-budget local-first project. It never provisions real cloud infrastructure, calls paid APIs, or incurs billing. All pricing catalogs and cost estimates are illustrative modeled figures for educational comparison only.

---

## System Architecture

```mermaid
flowchart LR
  UI["React 19 + Vite + React Flow + Motion (127.0.0.1:5173)"] -->|"Same-origin /api & /health proxy"| API["FastAPI API (127.0.0.1:8000)"]
  API -->|"PyMongo AsyncMongoClient (TLS/SRV)"| DB[("MongoDB Atlas M0 Free (db: stratum; or local 27018 fallback)")]
  API -->|"Clerk RS256 JWT + Backend API Sync"| Clerk["Clerk Auth (optional local_dev mode)"]
  Worker["Durable Worker (stratum.worker)"] -->|"Singleton Lease + Fencing Token"| DB
  Worker -->|"SimPy Discrete-Event Engine"| Sim["stratum.simulation"]
  API -->|"Cost · ML · Optimization · Reporting · Quotas"| Domain["stratum domain modules"]
```

### Tech Stack
- **Frontend**: React 19, TypeScript, Vite 8, Tailwind CSS v4, `@xyflow/react` (React Flow), Recharts, `motion` (`LazyMotion` + `domAnimation` with `MotionConfig reducedMotion="user"`), `@clerk/react` v6, Geist & Geist Mono typography.
- **Backend**: Python 3.12, FastAPI, Pydantic v2, PyMongo (`pymongo[srv]` + `AsyncMongoClient` + `certifi`), SimPy, NumPy/SciPy, scikit-learn, `PyJWT`, `httpx`.
- **Database**: **MongoDB Atlas M0 Free** (`mongodb+srv://`, TLS via `certifi`, `stratum` database, `$jsonSchema` validators on `projects` and `users`, unique/compound indexes, atomic `quota_counters`). Full local MongoDB 8.0 (`mongodb://127.0.0.1:27018`) compatibility is also retained for offline development and isolated testing.

---

## Platform Workspaces & Features

| Workspace | Route | Key Capabilities |
|---|---|---|
| **Public Overview & Sandbox** | `/` (signed out) or `/overview` | Seeded SimPy topology sandbox with animated illustrative flow, X-Ray overlays (`Util`, `Queue`, `Latency`, `Bottlenecks`), `01 Load / 02 Failure / 03 Recovery` story, and scroll-linked spec matrix. |
| **Projects Dashboard** | `/` | Searchable/sortable project list, starter architecture templates, recent simulation runs, unsaved draft recovery links, and live per-user quota summary. |
| **Architecture Designer** | `/projects/:id/designer` or `/architecture` | 7-component React Flow canvas (`Traffic Source`, `Load Balancer`, `App Server`, `Cache`, `Database`, `Message Queue`, `Background Worker`), live validation drawer, undo/redo (`30` steps), JSON import/export, `⌘K` Command Palette, debounced draft autosave (`1.2s` + `409` conflict detection), and immutable version publishing. |
| **Simulation Mission Control** | `/projects/:id` | Quick & versioned SimPy simulation runner, **Chaos Control Center** (component outages & link degradation), **Live Infrastructure Topology & X-Ray Replay** (aggregated `req/bucket` edge counts + Chaos Playback jump controls), Recharts throughput/latency/histogram charts, **Decimal128** cost attribution (`730h/mo`), explainable bottleneck detector, and **Engineering Insights** (Performance / Reliability / Cost trade-off tabs). |
| **ML Performance Prediction** | `/ml` | Local SimPy dataset generator, group-aware 70/15/15 train/val/test split, Random Forest / Gradient Boosting evaluation, SHA-256 verified `.joblib` loading, domain abstention, and `R² >= 0.50` target gating. |
| **Architecture Optimization** | `/projects/:id/optimize` | Two-stage candidate search (3-seed screening + 20-seed fresh validation), Pareto cost vs. P95 scatter plot, and `>= 1,000` sample/replication + 95% CI validation gating. |
| **Comparisons & Reports** | `/projects/:id/reports` | Side-by-side baseline vs. candidate deltas (with observation-window/version/pricing mismatch warnings) and reproducible **JSON**, **CSV** (formula-sanitized), and **HTML/PDF** (XSS-escaped + strict CSP) exports. |

---

## Prerequisites & Installation

- **macOS / Linux** (tested on Apple Silicon macOS)
- **Python 3.12+** (managed via `uv` in `backend/.venv`)
- **Node.js 24+** and `npm`
- **MongoDB Atlas M0 Free cluster** (primary) — or **MongoDB Community Server 8.0+** (`mongod`) if running in local fallback mode or running isolated local integration tests

```bash
# 1. Backend dependencies (creates backend/.venv from backend/uv.lock)
cd backend
uv sync --extra dev

# 2. Frontend dependencies (from frontend/package-lock.json)
cd ../frontend
npm ci

# 3. Create local environment file
cd ..
cp .env.example .env
```

---

## Authentication & Environment Configuration

STRATUM supports two explicit authentication modes controlled by `AUTH_MODE` in root `.env`:

1. **`local_dev` (Offline Loopback Mode)**
   - Set `AUTH_MODE=local_dev` in `.env` (restricted strictly to loopback hosts `127.0.0.1`, `localhost`, `::1`).
   - No external Clerk account required.
2. **`clerk` (Multi-User Clerk Mode)**
   - Set `AUTH_MODE=clerk` in `.env`, along with:
     - `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=pk_test_...` (also mirrored in `frontend/.env.local` as `VITE_CLERK_PUBLISHABLE_KEY`)
     - `CLERK_SECRET_KEY=sk_test_...` (server-side only; used to fetch authoritative email, name, profile image, `createdAt`, and `lastLoginAt` from Clerk's Backend API without relying solely on localhost webhooks)
     - `CLERK_AUTHORIZED_PARTIES=http://127.0.0.1:5173,http://localhost:5173`
   - Never commit `.env` or `frontend/.env.local`, and never expose `CLERK_SECRET_KEY` to the frontend.

### MongoDB `users` Collection & Multi-User Isolation
- MongoDB Atlas (`stratum` database, or local `127.0.0.1:27018`) stores user profiles in `stratum.users` (`_id`, unique `clerkUserId`, `name`, `email`, `profileImageUrl`, `status`, `createdAt`, `lastLoginAt`, `updatedAt`) with `$jsonSchema` (`additionalProperties: False`) forbidding passwords, session tokens, or OAuth credentials.
- Every project, version, draft, simulation, job, ML dataset/model/prediction, optimization study, comparison, and report is scoped by `ownerId`.
- Legacy unowned documents can be claimed explicitly via:
  ```bash
  backend/.venv/bin/python scripts/claim_legacy_data.py --owner-id <clerk_user_id>
  ```
- Non-destructive local-to-Atlas migration is supported via `scripts/migrate_local_to_atlas.py` (dry-run by default; `--execute` for live migration with `.bson` backup).

---

## Startup, Health Check & Shutdown

```bash
# Start full native stack (FastAPI 8000, stratum.worker, Vite 5173; skips local mongod when Atlas URI is configured)
./start.sh

# Non-destructive health check (/health/live + /health/ready + local services)
./scripts/health-check.sh

# Gracefully stop all STRATUM-managed processes while preserving DB data & artifacts
./stop.sh
```

- **App UI**: `http://127.0.0.1:5173`
- **API Docs**: `http://127.0.0.1:8000/docs`
- **MongoDB**: **MongoDB Atlas M0 (`stratum`)** when `MONGODB_URI=mongodb+srv://...` is set in `.env` (`start.sh` prints `Remote/Atlas configured (URI redacted)` and skips local `mongod`); or local `mongodb://127.0.0.1:27018` in local mode.
- **Docker Compose (Isolated Local)**: `compose.yaml` uses isolated `mongodb_data` / `ml_artifacts` volumes and Compass port `127.0.0.1:27019` (`docker compose up -d` / `docker compose down`).

---

## Demo Architectural Design (New User Walkthrough)

A ready-to-import 7-component **E-Commerce Checkout** topology is included in [`examples/demo-checkout-architecture.json`](examples/demo-checkout-architecture.json) with a full step-by-step tutorial in [`examples/README.md`](examples/README.md).

Quick summary of the demo flow:
1. Run `./start.sh` and open **http://127.0.0.1:5173**.
2. Create a project (e.g. `Checkout Demo`) and open **Designer**.
3. Click **Import JSON** (`Upload` icon) and choose `examples/demo-checkout-architecture.json`.
4. **Save Version (`v1`)** and click **Simulate** — observe `Checkout App Server (app-1)` saturating at `2` slots under `22 req/s` Poisson traffic.
5. Scale `app-1` capacity from `2` to `4`, save **`v2`**, re-run simulation, test **Chaos Control Center** (`+ App Outage 5s–9s`), inspect **Engineering Insights**, and export a report in **Reports**.

You can also seed pre-built demo projects directly into MongoDB:
```bash
backend/.venv/bin/python scripts/seed_demo.py
```

---

## Security, Quotas & Scientific Guarantees

- **Security Headers & Hardening**: Strict API `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, `Cross-Origin-Opener-Policy: same-origin`, `Cache-Control: no-store` on `/api/`, Svix HMAC-SHA256 webhook verification, and SHA-256 integrity verification before `.joblib` model loading.
- **Atomic Quotas & Rate Limiting**: Per-user API rate limiting (`120 req/min`) and linearizable MongoDB `quota_counters` reservation with crash-recovery TTL (`120s`) and reconciliation across projects (`25`), active jobs (`3`), ML datasets (`10`), ML models (`10`), and reports (`50`).
- **Scientific Correctness**: Warmup exclusion, strict request conservation (`generated == successful + rejected + failed + timed_out + unfinished`), analytical M/M/1 & Erlang C validation, `R² >= 0.50` ML target gating, and `inconclusive_validation` labeling when optimization runs fall below sample floors.

---

## Testing & Verification

```bash
# Backend lint + unit & simulation suites
cd backend
.venv/bin/ruff check src tests ../scripts
.venv/bin/pytest -q

# Full backend suite including MongoDB, multi-process quota, isolation & users tests
STRATUM_TEST_MONGODB_URI="mongodb://127.0.0.1:27018" .venv/bin/pytest -q

# Frontend TypeScript check, production build, and Vitest suite
cd ../frontend
npm run typecheck && npm run build && npm test
```

---

## Deployment

- **Live Web App:** https://stratum-eta-two.vercel.app
- **Backend API:** https://stratum-m2pp.onrender.com

### Architecture (₹0 Free-Tier Stack)
- **Frontend (Vercel Hobby):** React + Vite SPA deployed from `frontend/` (`frontend/vercel.json` configures SPA rewrites and security headers).
- **Backend + Worker (Render Free):** FastAPI (`uvicorn stratum.main:app --host 0.0.0.0 --port $PORT --workers 1`) running an in-process supervised worker (`EMBEDDED_WORKER_ENABLED=true`) from `backend/` (`render.yaml`).
- **Database & Artifacts (MongoDB Atlas M0 Free):** `stratum` database with `$jsonSchema` validators, indexes, and GridFS bucket `ml_artifacts` (`ARTIFACT_STORAGE_BACKEND=gridfs`) over TLS (`certifi`).
- **Authentication & Sessions (Clerk Free):** RS256 JWT verification (`AUTH_MODE=clerk`), authorized-party checks, and Svix-verified session/user lifecycle webhooks (`/api/v1/webhooks/clerk`).

### GitHub Automatic Deployment Workflow
- Both **Vercel** (Root Directory: `frontend`) and **Render** (Root Directory: `backend`, `render.yaml`) track the GitHub `main` branch.
- Every verified push to `main` automatically triggers a frontend build on Vercel and a lockfile-pinned backend build (`pip install --no-cache-dir -r requirements.lock.txt && pip install --no-cache-dir --no-deps .`) + `/health/ready` readiness check on Render.

### Prerequisites & Configuration Placeholders
Configure secrets exclusively in the Render and Vercel dashboards (never commit `.env` or credentials):
- **MongoDB Atlas M0:** Create the `stratum` database with a `readWrite` database user and allow Render outbound IP ranges in Network Access.
- **Clerk:** Add your frontend origin to **Authorized Parties**, and configure a webhook endpoint at `https://<your-render-service>.onrender.com/api/v1/webhooks/clerk` for `user.*` and `session.*` events.
- **Render Environment Variables:**
  - `MONGODB_URI=mongodb+srv://<user>:<url_encoded_password>@<cluster>.mongodb.net/?appName=Stratum`
  - `MONGODB_DATABASE=stratum`, `MONGODB_TIMEOUT_MS=10000`, `MONGODB_MAX_POOL_SIZE=20`
  - `AUTH_MODE=clerk`, `CLERK_PUBLISHABLE_KEY=pk_...`, `CLERK_SECRET_KEY=sk_...`, `CLERK_WEBHOOK_SECRET=whsec_...`
  - `CLERK_AUTHORIZED_PARTIES=https://<your-vercel-app>.vercel.app`, `CORS_ORIGINS=https://<your-vercel-app>.vercel.app`, `ALLOWED_HOSTS=<your-render-service>.onrender.com`
  - `EMBEDDED_WORKER_ENABLED=true`, `ARTIFACT_STORAGE_BACKEND=gridfs`, `MEMORY_LIMIT_MB=512`
- **Vercel Environment Variables:**
  - `VITE_API_BASE_URL=https://<your-render-service>.onrender.com`
  - `VITE_CLERK_PUBLISHABLE_KEY=pk_...`

### Free-Tier Limitations
- **Idle Spin-Down:** Render Free services spin down after 15 minutes of inactivity (~60s cold start on the next request). Do not use artificial keep-alive traffic.
- **Interrupted Jobs:** If Render spins down mid-simulation, `WorkerLeaseManager` expires the `15s` lease and the embedded worker reclaims `queued` / expired-lease jobs on wake-up.
- **512 MB RAM Ceiling:** Oversized ML dataset generation (`numConfigs * replicationsPerConfig > 200`) and oversized optimization sweeps (`maxCandidates * screeningSeeds + validationSeeds > 250`) are rejected with `422 workload_too_large` rather than degrading accuracy.

---

## Documentation Index

- [examples/README.md](examples/README.md) — Step-by-step new user walkthrough with [demo-checkout-architecture.json](examples/demo-checkout-architecture.json)
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — System boundaries, MongoDB collections, auth & `users` directory
- [docs/DESIGN.md](docs/DESIGN.md) — Obsidian Engineering 2.0 design tokens, motion system, and signature workspaces
- [docs/RULES.md](docs/RULES.md) — Scientific, cost, authentication, and security hardening rules
- [docs/PRD.md](docs/PRD.md) — Product requirements & scope
- [docs/TASKS.md](docs/TASKS.md) & [docs/MEMORY.md](docs/MEMORY.md) — Implementation ledger and verification evidence
