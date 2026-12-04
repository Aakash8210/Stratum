# STRATUM product requirements

Status: approved product/design baseline; documentation and Phase 1 foundation plus the initial Phase 2 simulation slice are authorized for implementation. Remaining MVP capabilities are requirements, not claims of completion. Last updated: 2026-12-02 (Asia/Kolkata).

## Identity and vision

**STRATUM — An Intelligent Cloud Infrastructure Simulation and Optimization Platform.**  
*Design. Simulate. Optimize. Before you deploy.*

STRATUM is an interactive cloud infrastructure design, simulation, performance engineering and optimization workspace. It enables reproducible, explainable experiments without provisioning real cloud resources. The first release must demonstrate the complete design-to-report workflow, including ML and optimization. The scientific core is the discrete-event engine; ML never substitutes for simulation evidence.

## Original problem statement

With the rapid adoption of cloud computing, designing scalable, reliable and cost-efficient infrastructure has become a significant challenge for developers, system architects and organizations. Cloud-based applications consist of interconnected components such as application servers, load balancers, databases, caches and message queues, whose performance depends on workload distribution, resource availability and architectural configuration.

Evaluating the performance and reliability of cloud architectures before deployment is often difficult, expensive and time-consuming. Conventional approaches frequently require provisioning actual cloud resources and conducting repeated performance tests, resulting in additional operational costs and development overhead. Furthermore, inefficient architectural decisions can lead to increased response times, resource bottlenecks, system failures and unnecessary infrastructure expenditure.

There is a need for an accessible and intelligent platform that enables users to design, simulate and evaluate cloud infrastructure under varying workload conditions without deploying actual cloud resources.

The proposed system, STRATUM, aims to address this problem by providing an interactive web-based platform for visual cloud architecture design, discrete-event simulation, performance analysis, failure modeling and infrastructure cost estimation. By integrating machine learning and optimization algorithms, the system aims to identify potential bottlenecks, predict performance under modeled conditions and recommend architectural improvements based on user-defined performance, reliability and budget constraints.

The platform aims to reduce infrastructure experimentation costs, support informed architectural decision-making and enable developers to evaluate cloud infrastructure designs within a controlled virtual environment.


## Target users and personas

The primary audience is software developers, cloud/DevOps engineers, system architects, computer science/engineering students and people learning distributed-system design. Basic cloud concepts are assumed; advanced simulation expertise is not.

| Persona | Goal | Product consequence |
|---|---|---|
| Developer evaluating a service | Understand saturation before choosing a configuration | Inspectable service-time/capacity assumptions and repeatable scenarios |
| Cloud engineer comparing options | Compare performance, reliability and cost | Matched baseline/candidate evidence and editable pricing |
| Architect explaining a trade-off | Defend a design with transparent evidence | Versioned inputs, bottleneck explanations and exportable reports |
| Student learning infrastructure | See what queues, redundancy and outages change | Templates, units, clear validation and modeled-condition explanations |

## Primary user journey

1. Create a project and open the architecture workspace.
2. Add and configure meaningful components and typed connections.
3. Configure workload, deadlines, seed and experiment settings.
4. Resolve validation errors and save the scenario.
5. Run a real discrete-event simulation and inspect latency, throughput, resource and queue metrics.
6. Explain a bottleneck from measured evidence.
7. Configure failure/recovery and compare normal and degraded behavior.
8. Inspect editable cost assumptions and estimated charges.
9. Request ML predictions for an eligible architecture.
10. Define budget, latency, throughput, success and applicable reliability constraints.
11. Search bounded configurations, validate the selected candidate through fresh simulation runs and compare it with baseline.
12. Save history and export a readable, provenance-bearing report.

The complete 17-step journey in the approved brief is represented by these combined steps; project/scenario/result persistence and distinct baseline/candidate records are required throughout.

## Functional requirements and acceptance

| ID | Requirement | Testable acceptance |
|---|---|---|
| FR-001 | Persistent single-user projects | Create/list/retrieve/rename/delete work through the API and remain consistent after restart |
| FR-002 | Visual architecture editor | Drag/drop, selection, editing, deletion, pan/zoom, controls, undo/redo, minimap and typed edges operate without decorative non-modeled nodes |
| FR-003 | Seven component types | Source, load balancer, app, database, cache, queue and worker each have tested simulation behavior |
| FR-004 | Architecture validation | Invalid types, endpoints, disconnected executable nodes, cycles, probabilities and capacities produce actionable errors |
| FR-005 | Architecture persistence and exchange | Versioned save/load and bounded schema-validated JSON import/export round-trip without losing modeled inputs |
| FR-006 | Reusable templates | Synchronous demonstration and asynchronous queue/worker examples provide reproducible configurations, never canned outputs |
| FR-007 | Workloads | Constant, Poisson, piecewise-variable/spike models, up to eight classes, explicit units and seeds |
| FR-008 | Real DES execution | Events model arrivals, routing, acquisition, finite queues, service, network delay, completion, rejection and timeout |
| FR-009 | Simulation provenance | Inputs, schema/engine versions, seed/stream definition and termination reason accompany results |
| FR-010 | Metrics | Mean/P50/P95/P99 latency, throughput, outcome rates, slot utilization, queue metrics, component metrics and time series use documented populations/windows |
| FR-011 | Failures/recovery | Component outages and network degradation obey explicit lifecycle rules and permit matched normal/degraded comparisons |
| FR-012 | Reliability | Observed request/job success and component uptime are labeled simulated, with no real-world SLA implication |
| FR-013 | Cost estimates | Editable hourly/monthly provisioned and usage costs expose currency, region, effective date, units, source and assumptions |
| FR-014 | Bottleneck explanations | Rules identify saturation, queue growth/waiting, failures, routing imbalance, underuse and cost inefficiency, with thresholds and supporting data |
| FR-015 | Dataset generation | Data originate only from validated engine runs with versioned manifest, configurations and seeds |
| FR-016 | Model evaluation | Dummy/linear and tree-model comparisons, grouped splits, held-out testing, MAE/RMSE and meaningful R² are recorded honestly |
| FR-017 | Bounded predictions | Eligibility checks topology, parameters, combinations and coverage; unsupported inputs receive a reason and simulation alternative |
| FR-018 | Simulation-driven search | Bounded candidate search observes user constraints and never treats ML as sole feasibility evidence |
| FR-019 | Recommendation validation | Selected candidate has independent multi-seed evidence and baseline comparison; infeasible/inconclusive/budget-limited outcomes remain distinct |
| FR-020 | Comparison | Saved baseline/alternative inputs, workloads, failures, metrics and costs can be compared with changed assumptions visible |
| FR-021 | Reports | HTML, structured JSON/CSV and browser print-to-PDF retain input/results/pricing/model provenance |
| FR-022 | Honest application states | Loading, error, empty, invalid, partial, unavailable and complete states are distinguishable; no pretend success |
| FR-023 | Execution controls | Jobs expose progress/cancellation; finite admission, memory, runtime, event and storage budgets prevent unbounded work |
| FR-024 | Accessible workspace | Keyboard forms, focus management, labels, non-color status cues and table alternatives support core journeys |

## Non-functional requirements

| ID | Requirement | Acceptance evidence |
|---|---|---|
| NFR-001 | Correctness first | Deterministic cases, conservation, capacity bounds, queueing benchmarks and failure tests pass |
| NFR-002 | Reproducibility | Same pinned engine/environment, immutable inputs and seed reproduce modeled outputs; wall time excluded |
| NFR-003 | Maintainability | Modular monolith, explicit contracts, minimal dependencies, domain engine independent of HTTP/database |
| NFR-004 | Persistence | MongoDB is the sole application database; restart does not erase projects or completed evidence |
| NFR-005 | Responsiveness | Expensive production workloads use bounded workers; UI does not claim execution until backend acknowledgement |
| NFR-006 | Security | Local unauthenticated service binds loopback, validates origins/hosts and inputs, rejects executable imports, protects artifacts |
| NFR-007 | Observability | Structured logs, run/job identifiers, typed errors and health/readiness; no secrets in output |
| NFR-008 | Resource control | Limits have executable checks and explicit partial/failed outcomes; benchmark measurements justify revisions |
| NFR-009 | Accessibility | Target WCAG AA contrast and keyboard operation; test actual dialogs and flows, not library claims |
| NFR-010 | Deployment readiness | Reproducible locks, Docker Compose, persistent volumes, safe exposure and documented setup |
| NFR-011 | Traceability | Each derivation links source run/configuration/catalog/model versions; immutability prevents retrospective mutation |
| NFR-012 | Evidence honesty | No fabricated simulation values, datasets, ML accuracy, prices, tests or completion status |

## Approved MVP boundaries

Single-user, local-first, no mandatory auth, paid service or cloud credentials. General supported DES compositions include all seven nodes. ML is narrower: one source, one load balancer, a homogeneous app pool, one cache and one database; initial healthy single-class scenarios only. The initial released targets are successful mean/P95 latency and successful throughput. `ARCHITECTURE.md` owns exact semantics and ranges.

ML and optimization are mandatory for the eventual first release, but are not implemented in the currently authorized Phase 1/initial Phase 2 slice. Their dependency is validated DES, not an arbitrary calendar milestone.

The required demonstration must support normal traffic, increased traffic, measured saturation/bottleneck detection, app/database outage, a changed architecture, prediction, cost-aware search, independent validation and comparison. Outcomes must be generated from events; neither improvement nor feasibility is predetermined.

## Current delivery authorization versus full MVP

Current work: finalize these documents; initialize React/FastAPI/MongoDB foundation; real project CRUD and restart persistence; truthful routes; typed, pure source → app → database constant-workload SimPy vertical slice and automated checks. Phase 1 must pass before the Phase 2 slice proceeds, without another routine approval. Stop after that authorized slice and final verification. All further phases need approval.

## Exclusions and future scope

No real cloud provisioning, provider integrations, authentication/collaboration/RBAC, payments, Kubernetes, microservices, Redis or Celery. No arbitrary user code, synchronous fan-out/join, cycles, general app chains or automatic retries. No database replication/consistency protocols, key-level eviction/coherence, packet/TCP/bandwidth simulation, closed-loop virtual users, autoscaling, CDN, object storage or API gateway until semantics are explicitly approved.

Research backlog: arbitrary-graph ML, graph neural networks, cross-family transfer, async-topology prediction, automated topology generation, reinforcement learning and calibration against real cloud benchmarks. They are not MVP requirements.

## Success metrics and acceptance walkthrough

Primary product success: a user independently completes the entire lifecycle and can explain assumptions, evidence and limitations. Release evidence must cover FR-001 through FR-024, zero fabricated output, reproducible saved demonstrations, and recommendations traceable to fresh validation runs.

Performance targets are measured on a declared reference machine; no unmeasured latency/runtime claim is a release fact. Prediction usefulness requires declared baseline improvement and tolerances fixed before final held-out evaluation. Usability evidence should record completion/failure of the full journey and points needing assistance; no user-study findings are asserted yet.

## Assumptions, constraints and risks

Users supply or accept explicit service-demand and pricing assumptions. Hardware labels do not determine real throughput. Successful-request latency alone can hide failures, so rates/counts accompany it. Finite windows create warm-up/drain effects. Queueing theory comparisons require their assumptions. Sparse ML coverage, rare failures and resource-limited searches can yield inconclusive results. Single-user no-auth mode must not be exposed publicly. Large evidence/model artifacts stay outside MongoDB documents.

The initial capacity/runtime envelopes in ARCHITECTURE are safety proposals awaiting benchmark confirmation, not scalability claims. Exact package compatibility is established by locks/builds during implementation.

## Open questions and change control

No product decision blocks the authorized foundation/slice. Remaining implementation measurements: benchmark-derived limits, final pricing reference values/provenance, pilot-derived ML error tolerances and dataset coverage. These must be resolved before their respective release gates. Material changes require explicit user approval; ordinary implementation choices may be recorded in TASKS/MEMORY without re-running brainstorming.

## Phase 14 Multi-User & Authentication Requirements
- Free-tier Clerk authentication (`@clerk/clerk-react` + FastAPI RS256 JWKS verification) with email, Google, and GitHub sign-in support when configured.
- Strict per-user `ownerId` isolation, personal workspace quota dashboard, rate/storage/job limits, explicit legacy ownership assignment (`scripts/claim_legacy_data.py`), and loopback-only `local_dev` offline mode.
