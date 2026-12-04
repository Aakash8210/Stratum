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
- Synchronized atomically on authenticated access (`get_current_user` → `sync_authenticated_user`) and via Svix HMAC-SHA256 verified Clerk webhooks (`POST /api/v1/webhooks/clerk` for `user.created`, `user.updated`, `user.deleted`).
- Existing `ownerId` mappings on projects and nested resources remain unchanged; `sync_existing_owners_to_users` backfills existing owners on startup without duplicates.
