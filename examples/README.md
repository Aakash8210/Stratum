# Demo Architectural Design — E-Commerce Checkout

This guide walks a first-time user through STRATUM using [demo-checkout-architecture.json](demo-checkout-architecture.json) — explaining **every component box, every configuration field, which UI button/dropdown to pick, and what each function does**.

---

## 1. What Each Box & Wire in the Demo Does

```mermaid
flowchart LR
  SRC["src-1: Checkout Ingress (22 req/s Poisson)"] -->|sync| LB["lb-1: Edge Load Balancer (round_robin)"]
  LB -->|sync| APP["app-1: Checkout App Server (cap=2, q=12, 100ms)"]
  APP -->|sync| CACHE["cache-1: Session & Cart Cache (75% hit, 4ms)"]
  CACHE -->|sync| DB["db-1: Orders Database (cap=4, q=16, 40ms)"]
  APP -.->|async| MQ["mq-1: Receipt Queue (q=50, 2ms)"]
  MQ -.->|async| WRK["wrk-1: Fulfillment Worker (cap=2, 60ms)"]
  WRK -->|sync| DB
```

| Node ID | Component Type (Left Palette) | Label | Config Fields & What They Do |
|---|---|---|---|
| `src-1` | **Traffic Source** (`traffic_source`) | Checkout Ingress | `rate_rps: 22`, `distribution: "poisson"` — Generates ~22 incoming requests per second with realistic random arrivals. |
| `lb-1` | **Load Balancer** (`load_balancer`) | Edge Load Balancer | `strategy: "round_robin"` — Distributes incoming traffic across downstream app servers. |
| `app-1` | **App Server** (`app_server`) | Checkout App Server | `capacity: 2` (2 concurrent workers), `queue_capacity: 12` (max waiting requests), `service_time_s: 0.1` (100 ms per request). Max throughput = `2 / 0.1 = 20 req/s` — **intentional bottleneck** since `22 > 20`. |
| `cache-1` | **Cache** (`cache`) | Session & Cart Cache | `capacity: 20`, `hit_probability: 0.75` (75% cache hits), `lookup_time_s: 0.004` (4 ms). Only the remaining **25% misses** hit the database. |
| `db-1` | **Database** (`database`) | Orders Database | `capacity: 4`, `queue_capacity: 16`, `service_time_s: 0.04` (40 ms). Handles cache misses and background worker writes. |
| `mq-1` | **Message Queue** (`message_queue`) | Receipt Queue | `queue_capacity: 50`, `enqueue_delay_s: 0.002` (2 ms). Buffers async receipt/fulfillment jobs so the user doesn't wait on them. |
| `wrk-1` | **Background Worker** (`background_worker`) | Fulfillment Worker | `capacity: 2`, `service_time_s: 0.06` (60 ms). Consumes jobs from `mq-1` asynchronously and writes to `db-1`. |

### Wire (`edge`) Types
- **`sync` (solid line)**: Caller waits for the downstream component to respond (`src-1 → lb-1 → app-1 → cache-1 → db-1`, and `wrk-1 → db-1`). Contributes directly to end-to-end request latency.
- **`async` (dashed line)**: Fire-and-forget enqueue (`app-1 → mq-1 → wrk-1`). Offloads work without blocking the synchronous checkout response.

---

## 2. Step-by-Step UI Walkthrough (Which Option & Button to Pick)

### Step A — Start STRATUM & Create a Project
1. Run `./start.sh` and open **http://127.0.0.1:5173** (sign in with Clerk if `AUTH_MODE=clerk`).
2. On the **Projects** dashboard (`/`):
   - Type **`Checkout Demo`** in the **Project Name** box and click **`Create Project`**.
   - On the new **`Checkout Demo`** card, click **`Designer`** (opens `/projects/<id>/designer`).

### Step B — Import & Save the Baseline (`v1`)
1. In the **top toolbar** of the Designer:
   - *(Tip: There is also a template dropdown next to Undo/Redo, e.g. `7-Component Cloud (Design)`, if you want a built-in starter instead of importing.)*
   - Click the **`Import JSON`** icon button (the **Upload arrow** button next to the Download icon) and select **`examples/demo-checkout-architecture.json`**.
2. Check the **bottom status bar**: it should turn green and read **`Executable Topology Ready · 7 nodes · 7 edges`**.
3. Wait ~1.5s for **`Draft saved`** (automatic draft autosave), then click **`Save Version`** in the top-right toolbar to lock immutable **`v1`**.

### Step C — Run the Baseline Simulation (See the Bottleneck)
1. Click the green **`Simulate`** button in the Designer toolbar (or click **Mission Control** in the top navigation bar to open `/projects/<id>`).
2. In the **Run Experiment** panel at the top of Mission Control:
   - In **Duration / Seed / Reps**, set Duration = `20` (seconds), Seed = `42`, Reps = `1` (or `3` for confidence intervals).
   - Leave **`Chaos Control Center — Scheduled Failure / Network Degradation`** unchecked for the clean baseline.
   - Click **`Run Experiment`**.
3. Once status shows **`succeeded`**, inspect the panels below:
   - **KPI & Recharts Analytics**: Notice elevated P95 latency and rejected/dropped requests.
   - **Live Infrastructure Topology & X-Ray**: Click the **`Bottlenecks`** or **`Queue`** pill above the topology canvas, then press **Play** to watch `req/bucket` flow and see `app-1` highlight as overloaded.
   - **Engineering Insights & Trade-Off Analysis**: Click between the **`Performance`**, **`Reliability`**, and **`Cost`** tabs to read why `app-1` is the bottleneck.

### Step D — Fix the Bottleneck & Compare (`v1` vs `v2`)
1. Go back to **Designer** (`/projects/<id>/designer`).
2. Click the **`Checkout App Server (app-1)`** box on the canvas to open the **right Inspector Panel**.
3. In the Inspector Panel:
   - Find **`Capacity`** and change it from **`2`** to **`4`** (raises max throughput from `20 req/s` to `40 req/s`).
   - *(Leave **`Queue Capacity (requests)`** at `12` and **`Local Service Time (seconds)`** at `0.1`.)*
4. Click **`Save Version`** (`v2`), then click **`Simulate`** (or go to Mission Control and click **`Run Experiment`** with Duration `20`, Seed `42`).
5. In Mission Control, open the **`Compare Baseline...`** dropdown and select your **`v1`** run — you will see P95 latency drop and success rate recover to ~100% alongside the hypothetical monthly cost delta.

### Step E — Test Chaos (Failure & Recovery Playback)
1. In Mission Control, check the **`Chaos Control Center — Scheduled Failure / Network Degradation`** checkbox.
2. Click **`+ App Outage (5s–9s)`** (or `+ Link Degradation (25% drop)`), then click **`Run Experiment`**.
3. Below the Live Topology canvas, click the **`OUTAGE app-1 (5s–9s)`** button in **Chaos Playback** to jump directly to the failure window and watch blocked edges turn red and recover after `9s`.

### Step F — ML Prediction, Optimization & Reports
- **ML Workspace (`/ml`)**: Generate a SimPy dataset (e.g. `30` configs × `2` reps), train a local scikit-learn model, pick **`Checkout Demo`** + **`v2`**, and click **`Predict Performance`** (enforces `R² >= 0.50` gating and abstains outside the training domain).
- **Optimization (`/projects/<id>/optimize`)**: Enter constraints (e.g. `Max Cost: $450/mo`, `Max P95: 350 ms`, `Min Success: 99%`) and run multi-seed screening + 20-seed validation.
- **Reports (`/projects/<id>/reports`)**: Select **`v1`** vs **`v2`**, create a **Report Snapshot**, and export as **JSON**, **CSV**, or **HTML/PDF** (`stratum-report-*.html`).
