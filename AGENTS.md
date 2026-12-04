# STRATUM (formerly STRATUM) agent instructions
Read docs/MEMORY.md, docs/TASKS.md and the relevant PRD, ARCHITECTURE, RULES and DESIGN sections before changes. Inspect actual code; documentation is not proof of implementation.
Use relevant installed skills: Superpowers planning/TDD/debugging/review/verification primary, Ponytail simplicity, Agent Skills and ECC specialist guidance. Avoid duplicate workflows.
MongoDB with official PyMongo is the only application database. Never introduce another database, Redis, Celery or microservices without explicit approval. Domain/simulation code must not query a database.
Preserve the approved scientific semantics: real SimPy events, reproducible seeds, conservation, explicit limits and truthful outputs. No fake simulation data, ML accuracy, prices or hidden placeholder behavior.
Verify critical changes with tests. Keep secrets out of files/logs. Avoid unrelated changes and destructive operations.
Update TASKS.md and MEMORY.md after milestones and update architecture when decisions change. Current authorization covers documentation, Phase 1 foundation and the Phase 2 simulation vertical slice continuously; stop after that scope, not between those two phases. Future expansion requires approval.
## Mandatory Zero-Budget Constraint

STRATUM is a zero-budget academic student project.

- Use free, open-source and locally executable technologies.
- Never purchase subscriptions, credits, licenses or paid services.
- Never provision actual cloud infrastructure.
- Never require paid APIs, hosted databases, GPU rentals or external ML services.
- Perform all simulation, dataset generation, ML training, inference and optimization locally.
- Use existing installed plugins and skills without purchasing additional tools.
- Minimize token consumption, redundant agent delegation and repeated context loading.
- If a proposed feature requires payment, implement a free local alternative or report the limitation.
- Never initiate any financial transaction.

These constraints apply to all agents, subagents, skills and future implementation phases.


## Runtime & Startup Standard
- Native MongoDB URI: `mongodb://127.0.0.1:27018`, database `stratum`.
- Root scripts: `./start.sh` (one-command background startup, PID tracking in `.runtime/pids/`, logs in `.runtime/logs/`) and `./stop.sh` (graceful shutdown of STRATUM-managed processes only; never drops DB or kills external MongoDB).
- Docker Compose (`compose.yaml`) is isolated from native mode (`mongodb_data` volume, `ml_artifacts` volume, Compass port `127.0.0.1:27019`).
