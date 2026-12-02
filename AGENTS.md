# InfraSim agent instructions
Read docs/MEMORY.md, docs/TASKS.md and the relevant PRD, ARCHITECTURE, RULES and DESIGN sections before changes. Inspect actual code; documentation is not proof of implementation.
Use relevant installed skills: Superpowers planning/TDD/debugging/review/verification primary, Ponytail simplicity, Agent Skills and ECC specialist guidance. Avoid duplicate workflows.
MongoDB with official PyMongo is the only application database. Never introduce another database, Redis, Celery or microservices without explicit approval. Domain/simulation code must not query a database.
Preserve the approved scientific semantics: real SimPy events, reproducible seeds, conservation, explicit limits and truthful outputs. No fake simulation data, ML accuracy, prices or hidden placeholder behavior.
Verify critical changes with tests. Keep secrets out of files/logs. Avoid unrelated changes and destructive operations.
Update TASKS.md and MEMORY.md after milestones and update architecture when decisions change. Current authorization covers documentation, Phase 1 foundation and the Phase 2 simulation vertical slice continuously; stop after that scope, not between those two phases. Future expansion requires approval.
