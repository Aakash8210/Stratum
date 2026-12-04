#!/usr/bin/env python3
"""Seed a reproducible local demo project into MongoDB (port 27018)."""

import asyncio
import hashlib
import json
import sys
from decimal import Decimal
from pathlib import Path
from uuid import uuid4

BACKEND_SRC = Path(__file__).resolve().parent.parent / "backend" / "src"
sys.path.insert(0, str(BACKEND_SRC))

from stratum.bottlenecks import detect_bottlenecks  # noqa: E402
from stratum.config import Settings  # noqa: E402
from stratum.cost import default_pricing_catalog, estimate_architecture_cost  # noqa: E402
from stratum.db import DatabaseManager  # noqa: E402
from stratum.models import utc_iso_now  # noqa: E402
from stratum.optimization import OptimizationConstraints, run_optimization_study  # noqa: E402
from stratum.pricing_routes import ensure_default_catalog  # noqa: E402
from stratum.reporting import compare_experiments  # noqa: E402
from stratum.simulation import (  # noqa: E402
    AppServerConfig,
    BackgroundWorkerConfig,
    CacheConfig,
    DatabaseConfig,
    EdgeSpec,
    FailureEventSpec,
    LoadBalancerConfig,
    MessageQueueConfig,
    SimulationConfig,
    TopologySpec,
    TrafficSourceConfig,
    run_simulation,
)
from stratum.version_models import compute_canonical_hash  # noqa: E402


def _topo_v1() -> TopologySpec:
    return TopologySpec(
        nodes=[
            TrafficSourceConfig(id="src-1", rate_rps=22.0, distribution="poisson"),
            LoadBalancerConfig(id="lb-1", strategy="round_robin"),
            AppServerConfig(id="app-1", capacity=2, queue_capacity=12, service_time_s=0.10),
            CacheConfig(id="cache-1", capacity=20, hit_probability=0.75, lookup_time_s=0.004),
            DatabaseConfig(id="db-1", capacity=4, queue_capacity=16, service_time_s=0.04),
            MessageQueueConfig(id="q-1", queue_capacity=40),
            BackgroundWorkerConfig(id="wrk-1", capacity=2, service_time_s=0.08),
        ],
        edges=[
            EdgeSpec(id="e1", source="src-1", target="lb-1"),
            EdgeSpec(id="e2", source="lb-1", target="app-1"),
            EdgeSpec(id="e3", source="app-1", target="cache-1"),
            EdgeSpec(id="e4", source="cache-1", target="db-1"),
            EdgeSpec(id="e5", source="app-1", target="q-1", kind="async"),
            EdgeSpec(id="e6", source="q-1", target="wrk-1", kind="async"),
        ],
    )


def _topo_v2_scaled() -> TopologySpec:
    topo = _topo_v1()
    new_nodes = [
        n.model_copy(update={"capacity": 4, "queue_capacity": 24}) if n.id == "app-1" else n
        for n in topo.nodes
    ]
    return topo.model_copy(update={"nodes": new_nodes})


async def main() -> None:
    settings = Settings()
    db = DatabaseManager(settings)
    await db.ensure_initialized()
    await ensure_default_catalog(db)

    now = utc_iso_now()
    project_name = "E-Commerce Checkout Demo"
    existing = await db.projects.find_one({"name": project_name})
    if existing:
        sample_exp = await db.experiments.find_one({"projectId": existing["_id"]})
        sample_arch = await db.architecture_versions.find_one({"projectId": existing["_id"]})
        sample_scen = await db.scenario_versions.find_one({"projectId": existing["_id"]})
        if (
            sample_exp
            and isinstance(sample_exp.get("schemaVersion"), str)
            and sample_arch
            and isinstance(sample_arch.get("schemaVersion"), str)
            and sample_scen
            and "durationS" in sample_scen
        ):
            print(f"Demo project already exists: {existing['_id']} ({project_name})")
            await db.close()
            return
        for coll in (
            db.architecture_versions,
            db.scenario_versions,
            db.experiments,
            db.simulation_results,
            db.comparisons,
            db.reports,
            db.optimization_studies,
        ):
            await coll.delete_many({"projectId": existing["_id"]})
        await db.projects.delete_one({"_id": existing["_id"]})

    project_id = str(uuid4())
    await db.projects.insert_one(
        {
            "_id": project_id,
            "ownerId": "local-dev",
            "name": project_name,
            "description": "Reproducible baseline, overload, failure, cost, and optimization demo.",
            "createdAt": now,
            "updatedAt": now,
        }
    )

    v1_topo = _topo_v1()
    v2_topo = _topo_v2_scaled()
    positions = {
        "src-1": {"x": 40, "y": 140},
        "lb-1": {"x": 240, "y": 140},
        "app-1": {"x": 440, "y": 140},
        "cache-1": {"x": 640, "y": 80},
        "db-1": {"x": 840, "y": 80},
        "q-1": {"x": 640, "y": 220},
        "wrk-1": {"x": 840, "y": 220},
    }

    v1_id, v2_id = str(uuid4()), str(uuid4())
    for vid, ver, name, topo in [
        (v1_id, 1, "Baseline 2-Slot App", v1_topo),
        (v2_id, 2, "Scaled 4-Slot App", v2_topo),
    ]:
        nodes_d = [n.model_dump() for n in topo.nodes]
        edges_d = [e.model_dump() for e in topo.edges]
        arch_hash = compute_canonical_hash(
            {"nodes": nodes_d, "edges": edges_d, "requestTimeoutS": topo.request_timeout_s}
        )
        await db.architecture_versions.insert_one(
            {
                "_id": vid,
                "projectId": project_id,
                "version": ver,
                "name": name,
                "description": f"Seeded demo architecture v{ver}",
                "nodes": nodes_d,
                "edges": edges_d,
                "positions": positions,
                "requestTimeoutS": topo.request_timeout_s,
                "schemaVersion": "1.0",
                "inputHash": arch_hash,
                "createdAt": now,
            }
        )

    scen_base_id, scen_fail_id = str(uuid4()), str(uuid4())
    base_cfg = SimulationConfig(duration_s=15.0, warmup_s=2.0, drain_s=1.0, seed=42)
    fail_cfg = SimulationConfig(
        duration_s=15.0,
        warmup_s=2.0,
        drain_s=1.0,
        seed=42,
        failure_events=[
            FailureEventSpec(
                id="outage-1",
                kind="component_outage",
                target_id="app-1",
                start_s=5.0,
                duration_s=4.0,
            )
        ],
    )

    for sid, arch_ref, sname, scfg in [
        (scen_base_id, v1_id, "Steady Peak (22 RPS, 15s)", base_cfg),
        (scen_fail_id, v2_id, "App Outage (5s-9s)", fail_cfg),
    ]:
        fe_list = [f.model_dump() for f in scfg.failure_events]
        scen_hash = compute_canonical_hash(
            {
                "architectureVersionId": arch_ref,
                "durationS": scfg.duration_s,
                "warmupS": scfg.warmup_s,
                "drainS": scfg.drain_s,
                "seed": scfg.seed,
                "failureEvents": fe_list,
            }
        )
        await db.scenario_versions.insert_one(
            {
                "_id": sid,
                "projectId": project_id,
                "architectureVersionId": arch_ref,
                "scenarioId": str(uuid4()),
                "version": 1,
                "name": sname,
                "durationS": scfg.duration_s,
                "warmupS": scfg.warmup_s,
                "drainS": scfg.drain_s,
                "seed": scfg.seed,
                "failureEvents": fe_list,
                "schemaVersion": "1.0",
                "inputHash": scen_hash,
                "config": scfg.model_dump(),
                "createdAt": now,
            }
        )

    catalog = default_pricing_catalog()
    runs = [
        ("baseline", v1_id, v1_topo, scen_base_id, base_cfg),
        ("scaled", v2_id, v2_topo, scen_base_id, base_cfg),
        ("outage", v2_id, v2_topo, scen_fail_id, fail_cfg),
    ]
    exp_docs: dict[str, tuple[dict, dict]] = {}

    for label, vid, topo, sid, scfg in runs:
        eid = str(uuid4())
        res_id = str(uuid4())
        snap = {"architecture": topo.model_dump(), "config": scfg.model_dump()}
        ihash = hashlib.sha256(json.dumps(snap, sort_keys=True).encode()).hexdigest()
        res = run_simulation(topo, scfg)
        cost = estimate_architecture_cost(topo, res, catalog)
        bns = detect_bottlenecks(topo, res)
        exp_doc = {
            "_id": eid,
            "projectId": project_id,
            "ownerId": "local-dev",
            "architectureVersionId": vid,
            "scenarioVersionId": sid,
            "status": "succeeded",
            "seed": scfg.seed,
            "replications": 1,
            "engineVersion": "0.1.0",
            "schemaVersion": "1.0",
            "jobId": str(uuid4()),
            "resultId": res_id,
            "inputHash": ihash,
            "inputSnapshot": snap,
            "createdAt": now,
            "updatedAt": now,
            "completedAt": now,
        }
        res_doc = {
            "_id": res_id,
            "experimentId": eid,
            "projectId": project_id,
            **res.model_dump(),
            "cost_estimate": cost.model_dump(),
            "bottlenecks": [b.model_dump() for b in bns],
            "createdAt": now,
        }
        await db.experiments.insert_one(exp_doc)
        await db.simulation_results.insert_one(res_doc)
        exp_docs[label] = (exp_doc, res_doc)

    # Seed comparison (baseline vs scaled)
    b_exp, b_res = exp_docs["baseline"]
    s_exp, s_res = exp_docs["scaled"]
    cmp_data = compare_experiments(b_exp, b_res, s_exp, s_res)
    cmp_id = str(uuid4())
    await db.comparisons.insert_one(
        {
            "_id": cmp_id,
            "projectId": project_id,
            "name": "Baseline (2-slot) vs Scaled (4-slot)",
            "createdAt": now,
            **cmp_data,
        }
    )

    # Seed optimization study
    opt = run_optimization_study(
        v1_topo,
        SimulationConfig(duration_s=8.0, warmup_s=1.0, drain_s=1.0, seed=1),
        catalog,
        OptimizationConstraints(
            max_monthly_cost=Decimal("400.00"),
            max_p95_latency_s=0.35,
            min_throughput_rps=18.0,
            min_success_rate=0.95,
            screening_seeds=3,
            validation_seeds=8,
            max_candidates=10,
        ),
    )
    await db.optimization_studies.insert_one(
        {
            "_id": str(uuid4()),
            "projectId": project_id,
            "architectureVersionId": v1_id,
            "scenarioVersionId": scen_base_id,
            "positions": positions,
            **opt.model_dump(),
            "createdAt": now,
        }
    )

    print(f"Seeded demo project {project_id} ({project_name}) successfully.")
    await db.close()


if __name__ == "__main__":
    asyncio.run(main())
