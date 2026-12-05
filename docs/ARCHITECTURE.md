# STRATUM Architecture

## System Overview
STRATUM is a local-first cloud infrastructure design, discrete-event simulation, and analysis platform.

- **Frontend**: React 19 + TypeScript + Vite + Tailwind CSS + React Flow + Recharts. Proxies `/api` and `/health` to `http://127.0.0.1:8000` in development.
- **Backend**: Python 3.12 + FastAPI + Pydantic v2 + official PyMongo (`AsyncMongoClient`).
- **Database**: MongoDB 8.0 (`stratum` database). MongoDB is the sole application database.
- **Simulation Engine**: Pure Python + SimPy + NumPy/SciPy, strictly decoupled from FastAPI and MongoDB.

## Boundaries
- `stratum.simulation`: Pure domain models and SimPy discrete-event engine. No database or HTTP imports.
- `stratum.db` / `stratum.repositories`: MongoDB connection lifecycle, schema validation (`$jsonSchema`), indexes, and CRUD.
- `stratum.api`: FastAPI routers, request/response validation, and structured error handling (`{error: {code, message, details?}}`).

## Phase 14 Authentication & Multi-User Isolation
- Supports two explicit modes: `local_dev` (loopback-only offline development) and `clerk` (free-tier Clerk RS256 JWT verification with signature, issuer, expiry, and authorized-party checks).
- Every user-owned collection (`projects`, `architecture_versions`, `scenario_versions`, `experiments`, `simulation_results`, `jobs`, `ml_datasets`, `ml_models`, `ml_predictions`, `optimization_studies`, `comparisons`, `reports`) enforces `ownerId` isolation and per-user rate/storage/job quotas.
- Legacy unowned documents are never exposed to new Clerk users and can be assigned explicitly via `scripts/claim_legacy_data.py --owner-id <user_id>`.

## Phase 16 User Directory (`users` Collection — Self-Hosted MongoDB)
- Retains self-hosted MongoDB 8.0 (`127.0.0.1:27018`, `stratum` database); no Atlas migration.
- Dedicated `users` collection (`_id` internal UUID, unique `clerkUserId`, `name`, `email`, `profileImageUrl`, `status`, `createdAt`, `lastLoginAt`, `updatedAt`) enforced via `$jsonSchema` (`additionalProperties: False`) and unique index on `clerkUserId`.
- Dedicated `login_events` collection (`_id`, `userId`, `clerkUserId`, `email`, `sessionId`, `authMode`, `loginAt`) enforced via `$jsonSchema` and a unique compound index on `(clerkUserId, sessionId)` so each genuine Clerk sign-in records exactly one event and updates `users.lastLoginAt`, while page refreshes, token refreshes, API requests, and restarts on the same session are deduplicated.
- Synchronized atomically on authenticated access (`get_current_user` → `sync_authenticated_user`) and via Svix HMAC-SHA256 verified Clerk webhooks (`POST /api/v1/webhooks/clerk` for `user.created`, `user.updated`, `user.deleted`).
- Existing `ownerId` mappings on projects and nested resources remain unchanged; `sync_existing_owners_to_users` backfills existing owners on startup without duplicates.

## MongoDB Atlas M0 & Hosted Free-Tier Compatibility
- **Dual URI Support**: `stratum.config.Settings` and `stratum.db.build_mongo_client_kwargs` support both local `mongodb://` (`127.0.0.1:27018`, `2000ms` timeout) and Atlas `mongodb+srv://` (`pymongo[srv]`/`dnspython`, `certifi` TLS CA bundle, `10000ms` default timeout, `maxPoolSize=20`, `retryWrites=True`).
- **Script Isolation**: `start.sh` and `scripts/health-check.sh` skip local `mongod` startup/TCP checks when `MONGODB_URI` targets Atlas/remote hosts, and never print URI credentials. `scripts/migrate_local_to_atlas.py` provides a dry-run-by-default, non-destructive BSON backup + idempotent migration path.
- **Render Free & Deployment Blockers**:
  1. **Background Worker**: Render Free does not provide an always-on free Background Worker for `python -m stratum.worker`; queued SimPy simulation jobs require either a hosted worker process or an explicit hosted execution strategy before live deployment.
  2. **Ephemeral Filesystem**: Render Free containers wipe local disk on restart/redeploy, so `.runtime/artifacts/ml` (`.csv` datasets and `.joblib` models) is not durable across deploys without external object storage.
  3. **Memory / Timeout Bounds**: Render Free provides `512 MB` RAM and spins down after 15 minutes of inactivity; large ML training/dataset jobs or multi-seed optimization sweeps can approach memory/HTTP timeout limits.
