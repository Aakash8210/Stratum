import asyncio
import os
from datetime import timedelta
from uuid import uuid4

import pytest
from pymongo import AsyncMongoClient
from test_api import PROJECTS, app_for, http_client, settings_for

from stratum.db import DatabaseManager
from stratum.job_queue import (
    WorkerLeaseManager,
    claim_next_job,
    publish_job_success,
    recover_stale_jobs,
    utc_now,
)
from stratum.worker import run_worker_once

pytestmark = pytest.mark.integration

VALID_NODES = [
    {"id": "src-1", "type": "traffic_source", "rate_rps": 2.0},
    {
        "id": "app-1",
        "type": "app_server",
        "capacity": 1,
        "queue_capacity": 5,
        "service_time_s": 0.1,
    },
    {
        "id": "db-1",
        "type": "database",
        "capacity": 1,
        "queue_capacity": 5,
        "service_time_s": 0.2,
    },
]
VALID_EDGES = [
    {"id": "e-1", "source": "src-1", "target": "app-1"},
    {"id": "e-2", "source": "app-1", "target": "db-1"},
]


@pytest.fixture
async def mongo_settings():
    uri = os.getenv("STRATUM_TEST_MONGODB_URI")
    if not uri:
        pytest.skip("Set STRATUM_TEST_MONGODB_URI to a test MongoDB server.")
    database = f"stratum_p3_test_{uuid4().hex}"
    async with AsyncMongoClient(uri, serverSelectionTimeoutMS=2_000) as client:
        await client.admin.command("ping")
        try:
            yield settings_for(uri, database)
        finally:
            await client.drop_database(database)


async def test_architecture_scenario_and_experiment_lifecycle(mongo_settings):
    app = app_for(mongo_settings)
    async with app.router.lifespan_context(app), http_client(app) as client:
        proj = (await client.post(PROJECTS, json={"name": "Phase 3 Project"})).json()
        pid = proj["id"]

        # Invalid topology rejected
        bad_arch = await client.post(
            f"{PROJECTS}/{pid}/architectures",
            json={"name": "Broken", "nodes": [VALID_NODES[0]], "edges": []},
        )
        assert bad_arch.status_code == 422

        # Create v1 architecture
        arch1_res = await client.post(
            f"{PROJECTS}/{pid}/architectures",
            json={"name": "Baseline", "nodes": VALID_NODES, "edges": VALID_EDGES},
        )
        assert arch1_res.status_code == 201, arch1_res.text
        arch1 = arch1_res.json()
        assert arch1["version"] == 1

        # Fork into v2
        arch2_res = await client.post(
            f"{PROJECTS}/{pid}/architectures/{arch1['id']}/fork",
            json={"name": "Baseline v2"},
        )
        assert arch2_res.status_code == 201
        arch2 = arch2_res.json()
        assert arch2["version"] == 2
        assert arch2["inputHash"] == arch1["inputHash"]

        latest = (await client.get(f"{PROJECTS}/{pid}/architectures/latest")).json()
        assert latest["id"] == arch2["id"]

        # Create scenario referencing v1
        scen_res = await client.post(
            f"{PROJECTS}/{pid}/scenarios",
            json={
                "architectureVersionId": arch1["id"],
                "name": "Constant 2 RPS",
                "durationS": 5.0,
                "seed": 42,
            },
        )
        assert scen_res.status_code == 201, scen_res.text
        scen = scen_res.json()
        assert scen["version"] == 1

        # Submit experiment with idempotency key
        sub1 = await client.post(
            f"{PROJECTS}/{pid}/experiments",
            headers={"Idempotency-Key": "run-1"},
            json={"architectureVersionId": arch1["id"], "scenarioVersionId": scen["id"]},
        )
        assert sub1.status_code == 202, sub1.text
        exp_id = sub1.json()["experiment"]["id"]
        job_id = sub1.json()["job"]["id"]

        # Idempotent replay returns same experiment and job
        sub2 = await client.post(
            f"{PROJECTS}/{pid}/experiments",
            headers={"Idempotency-Key": "run-1"},
            json={"architectureVersionId": arch1["id"], "scenarioVersionId": scen["id"]},
        )
        assert sub2.status_code == 202
        assert sub2.json()["experiment"]["id"] == exp_id
        assert sub2.json()["job"]["id"] == job_id

        # Execute via worker
        db = DatabaseManager(mongo_settings)
        await db.ensure_initialized()
        try:
            outcome = await run_worker_once(db, worker_id="test-worker-1")
            assert outcome == "succeeded"
        finally:
            await db.close()

        # Verify experiment result persisted and matches deterministic SimPy calculation
        detail = (await client.get(f"{PROJECTS}/{pid}/experiments/{exp_id}")).json()
        assert detail["experiment"]["status"] == "succeeded"
        assert detail["job"]["status"] == "succeeded"
        assert detail["result"]["generated"] == 10
        assert detail["result"]["successful"] == 10
        assert detail["result"]["mean_latency_s"] == pytest.approx(0.3, rel=1e-6)


async def test_singleton_worker_lease_fencing_and_stale_recovery(mongo_settings):
    db = DatabaseManager(mongo_settings)
    await db.ensure_initialized()
    try:
        w1 = WorkerLeaseManager(db, "worker-1", lease_ttl_s=10.0)
        w2 = WorkerLeaseManager(db, "worker-2", lease_ttl_s=10.0)

        t1 = await w1.acquire()
        assert t1 == 1
        # w2 cannot acquire while w1 holds valid lease
        assert await w2.acquire() is None

        # Simulate w1 lease expiration
        await db.worker_leases.update_one(
            {"_id": "global_simulation_worker"},
            {"$set": {"leaseExpiresAt": utc_now() - timedelta(seconds=1)}},
        )
        t2 = await w2.acquire()
        assert t2 == 2

        # Enqueue a job and claim it with w1 (stale) vs w2 (current)
        app = app_for(mongo_settings)
        async with app.router.lifespan_context(app), http_client(app) as client:
            pid = (await client.post(PROJECTS, json={"name": "Lease Test"})).json()["id"]
            aid = (
                await client.post(
                    f"{PROJECTS}/{pid}/architectures",
                    json={"name": "A", "nodes": VALID_NODES, "edges": VALID_EDGES},
                )
            ).json()["id"]
            sid = (
                await client.post(
                    f"{PROJECTS}/{pid}/scenarios",
                    json={"architectureVersionId": aid, "name": "S", "durationS": 2.0, "seed": 1},
                )
            ).json()["id"]
            sub = (
                await client.post(
                    f"{PROJECTS}/{pid}/experiments",
                    json={"architectureVersionId": aid, "scenarioVersionId": sid},
                )
            ).json()
            exp_id = sub["experiment"]["id"]
            job_id = sub["job"]["id"]

        job1 = await claim_next_job(db, "worker-1", t1, lease_ttl_s=0.1)
        assert job1 is not None
        attempt1 = job1["currentAttemptId"]

        # Wait briefly so job1's lease expires, then recover and re-claim by w2
        await asyncio.sleep(0.15)
        recovered = await recover_stale_jobs(db)
        assert recovered == 1

        job2 = await claim_next_job(db, "worker-2", t2, lease_ttl_s=10.0)
        assert job2 is not None
        assert job2["fencingToken"] == t2

        # Stale worker-1 with old attempt1 + t1 is fenced out and cannot publish!
        stale_ok = await publish_job_success(
            db, job_id, attempt1, t1, exp_id, pid, {"fake": True}
        )
        assert stale_ok is False

        # Authoritative worker-2 succeeds
        auth_ok = await publish_job_success(
            db, job_id, job2["currentAttemptId"], t2, exp_id, pid, {"generated": 4}
        )
        assert auth_ok is True
    finally:
        await db.close()


async def test_queued_experiment_cancellation_and_worker_skip(mongo_settings):
    app = app_for(mongo_settings)
    async with app.router.lifespan_context(app), http_client(app) as client:
        pid = (await client.post(PROJECTS, json={"name": "Cancel Test"})).json()["id"]
        aid = (
            await client.post(
                f"{PROJECTS}/{pid}/architectures",
                json={"name": "A", "nodes": VALID_NODES, "edges": VALID_EDGES},
            )
        ).json()["id"]
        sid = (
            await client.post(
                f"{PROJECTS}/{pid}/scenarios",
                json={"architectureVersionId": aid, "name": "S", "durationS": 2.0, "seed": 1},
            )
        ).json()["id"]
        sub = (
            await client.post(
                f"{PROJECTS}/{pid}/experiments",
                json={"architectureVersionId": aid, "scenarioVersionId": sid},
            )
        ).json()
        exp_id = sub["experiment"]["id"]

        cancel_res = await client.post(f"{PROJECTS}/{pid}/experiments/{exp_id}/cancel")
        assert cancel_res.status_code == 200
        assert cancel_res.json()["status"] == "cancelled"

        detail = (await client.get(f"{PROJECTS}/{pid}/experiments/{exp_id}")).json()
        assert detail["experiment"]["status"] == "cancelled"

        # Worker should find no runnable job
        db = DatabaseManager(mongo_settings)
        await db.ensure_initialized()
        try:
            outcome = await run_worker_once(db, worker_id="test-worker-cancel")
            assert outcome is None
        finally:
            await db.close()
