# InfraSim Architecture

## System Overview
InfraSim is a local-first cloud infrastructure design, discrete-event simulation, and analysis platform.

- **Frontend**: React 19 + TypeScript + Vite + Tailwind CSS + React Flow + Recharts. Proxies `/api` and `/health` to `http://127.0.0.1:8000` in development.
- **Backend**: Python 3.12 + FastAPI + Pydantic v2 + official PyMongo (`AsyncMongoClient`).
- **Database**: MongoDB 8.0 (`infrasim` database). MongoDB is the sole application database.
- **Simulation Engine**: Pure Python + SimPy + NumPy/SciPy, strictly decoupled from FastAPI and MongoDB.

## Boundaries
- `infrasim.simulation`: Pure domain models and SimPy discrete-event engine. No database or HTTP imports.
- `infrasim.db` / `infrasim.repositories`: MongoDB connection lifecycle, schema validation (`$jsonSchema`), indexes, and CRUD.
- `infrasim.api`: FastAPI routers, request/response validation, and structured error handling (`{error: {code, message, details?}}`).
