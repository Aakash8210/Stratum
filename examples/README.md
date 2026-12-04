# Demo Architectural Design — E-Commerce Checkout

This guide walks a first-time user through STRATUM using [demo-checkout-architecture.json](demo-checkout-architecture.json), a complete 7-component topology that intentionally starts with a capacity bottleneck so you can observe, diagnose, scale, stress-test, optimize, and export real simulation results.

## Architecture Topology

```mermaid
flowchart LR
  SRC["Checkout Ingress (22 req/s Poisson)"] --> LB["Edge Load Balancer (round_robin)"]
  LB --> APP["Checkout App Server (cap=2, q=12, 100ms)"]
  APP --> CACHE["Session & Cart Cache (75% hit, 4ms)"]
  CACHE --> DB["Orders Database (cap=4, q=16, 40ms)"]
  APP -.->|async| MQ["Receipt Queue (q=50)"]
  MQ -.->|async| WRK["Fulfillment Worker (cap=2, 60ms)"]
  WRK --> DB
```

### Why These Numbers?
- **Checkout Ingress (`src-1`)** sends **22 req/s** (Poisson).
- **Checkout App Server (`app-1`)** starts with **`capacity: 2`** and **`service_time_s: 0.1` (100 ms)**, giving a theoretical max throughput of `2 / 0.1 = 20 req/s`. Since `22 > 20`, **requests will queue and overflow** (`q=12`).
- **Session & Cart Cache (`cache-1`)** absorbs **75%** of lookups in **4 ms**, forwarding only 25% cache misses to **Orders Database (`db-1`)**.
- **Receipt Queue (`mq-1`)** and **Fulfillment Worker (`wrk-1`)** offload asynchronous post-checkout tasks without blocking the synchronous request path.

---

## Step-by-Step Walkthrough in STRATUM

### 1. Start STRATUM & Sign In
```bash
./start.sh
```
Open **http://127.0.0.1:5173** and sign in (via Clerk in `clerk` mode, or directly in `local_dev` mode).

### 2. Create a Project & Import the Demo Architecture
1. On the **Projects** dashboard (`/`), create a project named **`Checkout Demo`**.
2. Click **Designer** on the project card to open `/projects/<id>/designer`.
3. In the top toolbar, click the **Import JSON** icon button (`Upload`) and select **`examples/demo-checkout-architecture.json`**.
4. Confirm the bottom validation bar turns green: **`Executable Topology Ready · 7 nodes · 7 edges`**.
5. Wait ~1.5s to see **Draft saved**, then click **Save Version** (`v1`).

### 3. Run Baseline Simulation (Observe the Bottleneck)
1. Click **Simulate** in the Designer toolbar (or open the project's **Simulation Mission Control**).
2. Run a simulation (`duration: 20s`, `seed: 42`).
3. Inspect the results:
   - **Analytics Charts**: Notice elevated mean/P95 latency and request rejections.
   - **Explainable Bottleneck Inspector & Engineering Insights**: Switch between **Performance**, **Reliability**, and **Cost** tabs to see `app-1` flagged as saturated.
   - **Live Infrastructure Topology & X-Ray**: Toggle **Utilization**, **Queue**, **Latency**, and **Bottlenecks**, then press **Play** to watch `req/bucket` flow across the timeline.

### 4. Scale the Bottleneck & Compare (`v1` vs `v2`)
1. Return to the **Designer**, click **`Checkout App Server (app-1)`**, and change **Capacity** from `2` to `4` in the right Inspector panel.
2. Click **Save Version** (`v2`) and run a second simulation (`duration: 20s`, `seed: 42`).
3. Use **Compare Baseline** in Mission Control (or open **Reports**) to compare `v1` vs `v2`: latency drops sharply and success rate recovers to ~100% for a modest hypothetical monthly cost increase.

### 5. Inject Chaos (Failure & Recovery Playback)
1. In **Simulation Mission Control**, expand **Chaos Control Center** and click **`+ App Outage (5s–9s)`** (or `+ Link Degradation (25% drop)`).
2. Run the simulation, then use **Chaos Playback** (`OUTAGE app-1 (5s–9s)`) below the topology canvas to jump straight to the outage bucket and watch edges turn red (`blocked`).

### 6. Run ML Surrogate & Optimization
- **ML Predictions (`/ml`)**: Generate a SimPy dataset (e.g. `30` configs × `2` reps), train a local scikit-learn surrogate model, select your `Checkout Demo` project + version, and click **Predict Performance** (note `R² >= 0.50` gating and out-of-domain abstention).
- **Optimization (`/projects/<id>/optimize`)**: Set constraints (e.g. `Max Cost: $450/mo`, `Max P95: 350 ms`, `Min Success: 99%`) and run multi-seed screening + 20-seed validation.

### 7. Export a Reproducible Engineering Report
1. Open **Reports** (`/projects/<id>/reports`).
2. Generate a side-by-side comparison (`v1` vs `v2`) and a **Report Snapshot**.
3. Export as **JSON**, **CSV** (formula-injection sanitized), or **Printable HTML/PDF** (`stratum-report-*.html`).
