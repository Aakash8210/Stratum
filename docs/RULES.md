# InfraSim Engineering Rules

1. **Database**: MongoDB with official PyMongo (`AsyncMongoClient`) is the only application database. Never introduce PostgreSQL, SQLite, SQLAlchemy, Alembic, Redis, or Celery.
2. **Simulation Isolation**: Simulation logic (`infrasim.simulation`) must never import FastAPI, PyMongo, or query any database.
3. **Truthfulness**: Never fabricate simulation outputs, ML metrics, or test results. Phase 1 architecture view must honestly show an empty/unavailable state until simulation is wired.
4. **Validation & Security**: Use Pydantic v2 `extra="forbid"` on request bodies, strict UUID validation, bounded pagination (`limit` 1..100, `offset` 0..100000), and MongoDB `$jsonSchema` collection validators. Never leak internal host/URI details in error responses.
5. **Testing**: Use TDD for critical logic. Verify with `pytest`, `ruff`, `tsc`, `vite build`, and real MongoDB integration tests.
