# STRATUM Engineering Rules

1. **Database**: MongoDB with official PyMongo (`AsyncMongoClient`) is the only application database. Never introduce PostgreSQL, SQLite, SQLAlchemy, Alembic, Redis, or Celery.
2. **Simulation Isolation**: Simulation logic (`stratum.simulation`) must never import FastAPI, PyMongo, or query any database.
3. **Truthfulness**: Never fabricate simulation outputs, ML metrics, or test results. Phase 1 architecture view must honestly show an empty/unavailable state until simulation is wired.
4. **Validation & Security**: Use Pydantic v2 `extra="forbid"` on request bodies, strict UUID validation, bounded pagination (`limit` 1..100, `offset` 0..100000), and MongoDB `$jsonSchema` collection validators. Never leak internal host/URI details in error responses.
5. **Testing**: Use TDD for critical logic. Verify with `pytest`, `ruff`, `tsc`, `vite build`, and real MongoDB integration tests.
## Financial and Infrastructure Constraints

**Maximum additional project budget: ₹0.**

- Local-first development and execution.
- MongoDB Community Server as the local database.
- Free and open-source dependencies compatible with academic use.
- No mandatory paid hosting, domains, databases, APIs or external services.
- No actual AWS, Azure or GCP resource provisioning.
- No paid datasets, pretrained model purchases or cloud-based ML training.
- No free trials requiring payment details or automatic paid renewals.
- No dependencies on services that become mandatory paid services after exceeding free-tier limits.
- Keep computational workloads within the available MacBook hardware capabilities.

### Simulated Cost Disclaimer

All infrastructure cost calculations represent hypothetical modeled expenses, not actual charges.

Clearly label pricing and cost analytics as simulated estimates. Illustrative pricing catalogs must identify their source and assumptions.

STRATUM must never create, deploy, purchase or modify actual cloud resources.

Cost optimization must operate exclusively on simulated architectures and hypothetical pricing.

These constraints are mandatory throughout development, testing, demonstration and final delivery.

## Authentication & Isolation Rules (Phase 14)
- Never trust client-supplied user IDs; derive `user_id` exclusively from verified Clerk JWT `sub` claims in `clerk` mode (or loopback-restricted `local-dev` in `local_dev` mode).
- Public/`clerk` mode must fail closed (`401`/`503`) on missing configuration, missing Bearer tokens, expired tokens, or issuer/AZP mismatches.
- Never expose unowned legacy records to new users; assign legacy ownership explicitly via `scripts/claim_legacy_data.py`.

## Security & Quota Hardening Rules (Phase 15.1)
- Every API response must carry strict security headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, `Cross-Origin-Opener-Policy: same-origin`, `Content-Security-Policy`, and `Cache-Control: no-store` on `/api/`).
- Exported HTML reports must escape all dynamic fields (`html.escape`) and enforce a strict report CSP (`default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`).
- All per-user resource quotas (projects, active jobs, ML datasets, ML models, reports) must be enforced both under `user_quota_lock` and atomically against MongoDB (`insert_with_user_quota` rollback on excess).
- ML model artifacts (`.joblib`) must be stored inside `safe_user_artifact_root`, stripped (`artifactPath`) from public API responses, and SHA-256 verified (`load_verified_model_bundle`) prior to deserialization.

## User Directory Rules (Phase 16)
- Retain self-hosted MongoDB; never store passwords, session tokens, or OAuth credentials in the `users` collection (enforced by `$jsonSchema` `additionalProperties: False`).
- Enforce `status == "active"` on authenticated requests (`403 account_disabled` for `suspended` or `deleted` users).
- Verify all Clerk webhooks using Svix HMAC-SHA256 (`CLERK_WEBHOOK_SECRET`, `±300s` replay window) before updating `users`.
