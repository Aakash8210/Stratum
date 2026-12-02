# InfraSim Memory

## Environment
- OS: macOS arm64
- Node: v24.20.0 / npm
- Python: 3.12.16 managed via project-local `.tools/bin/uv` in `backend/.venv`
- MongoDB: 8.0.38 (`/opt/homebrew/bin/mongod`), loopback port `27018` via `scripts/start-mongodb.sh`
- Docker: Not available in current shell; `compose.yaml` maintained for containerized runs (pending).
- Browser DevTools: Chrome `DevToolsActivePort` not enabled; Playwright 1.65.2 available for future E2E/screenshot verification.

## Progress Log
- **2026-12-02 (Phase 1–4)**: Completed foundation, vertical slice, MongoDB persistence & durable worker, Obsidian Engineering design system, and 7-component React Flow designer.
- **2026-12-02 (Phase 5)**: Completed `P5-SIM` (`ENGINE_VERSION = "0.2.0"`):
  - All 7 components executable in SimPy (`traffic_source`, `load_balancer`, `app_server`, `database`, `cache`, `message_queue`, `background_worker`).
  - Constant, Poisson, and piecewise workloads; request classes; warm-up & drain observation windows; directional network latencies; deadline propagation with deterministic priority tie-breaking (`0`=deadline, `1`=service, `2`=arrival) and safe resource release (`acquire_with_deadline` checks deadline before `res.request()` and releases if triggered on timeout).
  - Round-robin, weighted-random, and least-outstanding load balancing; explicit cache hit/miss with DB miss path; bounded message queue reservation/commit with FIFO worker consumption (workers acquire slot before `store.get()`).
  - Benchmark (30s, Poisson 100 RPS, 7 nodes): `wall_s=0.149s`, `generated=2973`, `successful=2213`, `async_accepted=2213`, `async_completed=1709`, `result_bytes=6106`.
  - Verified: `ruff check src tests` (0 errors), `pytest tests/test_api.py tests/test_simulation_slice.py tests/test_simulation_phase5.py` (29 passed), `pytest tests/test_mongodb.py tests/test_phase3_persistence_and_jobs.py` (5 passed), `npm run build` (`tsc --noEmit && vite build`), `npm test` (6 passed).

## Next Implementation Task
- **Phase 6 (`P6-VAL`)**: Mathematical validation (M/M/1, M/M/c, Little's Law, independent replications, confidence intervals) and Performance Analytics dashboard with Recharts time-series & component breakdowns.
