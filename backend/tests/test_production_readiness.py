import asyncio
import os
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import certifi
import pytest
from httpx import ASGITransport, AsyncClient

from stratum.auth import safe_user_artifact_root
from stratum.config import Settings
from stratum.db import DatabaseManager, build_mongo_client_kwargs
from stratum.errors import AppError
from stratum.job_queue import recover_stale_jobs
from stratum.main import create_app
from stratum.ml.storage import check_user_artifact_storage_quota, materialize_gridfs_artifact
from stratum.worker import EmbeddedWorkerSupervisor


def _test_settings(db_name: str, **overrides) -> Settings:
    mongo_uri = os.environ.get("STRATUM_TEST_MONGODB_URI", "mongodb://127.0.0.1:27018")
    return Settings(
        _env_file=None,
        mongodb_uri=mongo_uri,
        mongodb_database=db_name,
        auth_mode="local_dev",
        **overrides,
    )


@pytest.mark.asyncio
async def test_gridfs_persistence_isolation_checksums_and_missing_artifacts(tmp_path) -> None:
    mongo_uri = os.environ.get("STRATUM_TEST_MONGODB_URI")
    if not mongo_uri:
        pytest.skip("Set STRATUM_TEST_MONGODB_URI to a test MongoDB server.")

    db_name = f"stratum_prod_ml_{uuid4().hex[:8]}"
    settings = _test_settings(
        db_name,
        artifact_dir=str(tmp_path / "ml"),
        artifact_storage_backend="gridfs",
        memory_limit_mb=512,
    )
    app = create_app(settings)
    db = DatabaseManager(settings)
    await db.startup()
    app.state.db = db
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://127.0.0.1:8000") as ac:
            ds_res = await ac.post(
                "/api/v1/ml/datasets/generate",
                json={"numConfigs": 20, "replicationsPerConfig": 1, "seed": 42},
            )
            assert ds_res.status_code == 201, ds_res.text
            ds_body = ds_res.json()
            assert ds_body["storageBackend"] == "gridfs"
            assert ds_body["sizeBytes"] > 0
            assert "artifactPath" not in ds_body
            assert "gridfsFileId" not in ds_body

            train_res = await ac.post(
                "/api/v1/ml/train",
                json={"datasetId": ds_body["id"], "seed": 42},
            )
            assert train_res.status_code == 201, train_res.text
            model_body = train_res.json()
            assert model_body["storageBackend"] == "gridfs"
            assert model_body["sizeBytes"] > 0

            # Cross-user isolation on GridFS materialization
            model_doc = await db.ml_models.find_one({"_id": model_body["id"]})
            assert model_doc is not None
            with pytest.raises(AppError) as exc_info:
                await materialize_gridfs_artifact(
                    db, model_doc, owner_id="different-user", suffix=".joblib"
                )
            assert exc_info.value.status_code == 403

            # Checksum tamper detection
            tampered = {**model_doc, "sha256": "0" * 64}
            with pytest.raises(AppError) as sha_exc:
                await materialize_gridfs_artifact(
                    db, tampered, owner_id=model_doc["ownerId"], suffix=".joblib"
                )
            assert sha_exc.value.status_code == 500

            # Missing legacy artifact stays explicitly unavailable (404)
            missing_ds_id = str(uuid4())
            missing_path = safe_user_artifact_root(tmp_path / "ml", "local-dev") / "missing.csv"
            await db.ml_datasets.insert_one(
                {
                    "_id": missing_ds_id,
                    "ownerId": "local-dev",
                    "artifactPath": str(missing_path),
                    "sha256": "a" * 64,
                }
            )
            miss_res = await ac.post(
                "/api/v1/ml/train",
                json={"datasetId": missing_ds_id, "seed": 42},
            )
            assert miss_res.status_code == 404
            assert miss_res.json()["error"]["code"] == "artifact_unavailable"

            # Storage quota enforcement
            db.settings.max_artifact_storage_bytes_per_user = 100
            with pytest.raises(AppError) as quota_exc:
                await check_user_artifact_storage_quota(db, "local-dev", 1024)
            assert quota_exc.value.status_code == 429
    finally:
        await db.client.drop_database(db_name)
        await db.close()


@pytest.mark.asyncio
async def test_oversized_workload_explicitly_rejected_at_512mb(tmp_path) -> None:
    mongo_uri = os.environ.get("STRATUM_TEST_MONGODB_URI")
    if not mongo_uri:
        pytest.skip("Set STRATUM_TEST_MONGODB_URI to a test MongoDB server.")

    db_name = f"stratum_prod_mem_{uuid4().hex[:8]}"
    settings = _test_settings(db_name, artifact_dir=str(tmp_path), memory_limit_mb=512)
    app = create_app(settings)
    db = DatabaseManager(settings)
    await db.startup()
    app.state.db = db
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://127.0.0.1:8000") as ac:
            ml_res = await ac.post(
                "/api/v1/ml/datasets/generate",
                json={"numConfigs": 80, "replicationsPerConfig": 3, "seed": 42},
            )
            assert ml_res.status_code == 422
            assert ml_res.json()["error"]["code"] == "workload_too_large"

            opt_res = await ac.post(
                f"/api/v1/projects/{uuid4()}/optimizations",
                json={
                    "architectureVersionId": str(uuid4()),
                    "scenarioVersionId": str(uuid4()),
                    "maxCandidates": 60,
                    "screeningSeeds": 5,
                    "validationSeeds": 20,
                },
            )
            assert opt_res.status_code == 422
            assert opt_res.json()["error"]["code"] == "workload_too_large"
    finally:
        await db.client.drop_database(db_name)
        await db.close()


@pytest.mark.asyncio
async def test_cors_allowed_hosts_and_fail_closed_clerk() -> None:
    settings = Settings(
        _env_file=None,
        auth_mode="clerk",
        clerk_publishable_key="pk_test_example",
        clerk_issuer="https://example.clerk.accounts.dev",
        clerk_jwks_url="https://example.clerk.accounts.dev/.well-known/jwks.json",
        allowed_hosts=("stratum-api.onrender.com", "127.0.0.1"),
        cors_origins=("https://stratum.vercel.app",),
    )
    app = create_app(settings)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="https://stratum-api.onrender.com") as ac:
        ok = await ac.options(
            "/api/v1/projects",
            headers={
                "Host": "stratum-api.onrender.com",
                "Origin": "https://stratum.vercel.app",
                "Access-Control-Request-Method": "GET",
            },
        )
        assert ok.status_code == 200
        assert ok.headers.get("access-control-allow-origin") == "https://stratum.vercel.app"

        bad_origin = await ac.get(
            "/api/v1/projects",
            headers={"Host": "stratum-api.onrender.com", "Origin": "https://evil.example.com"},
        )
        assert bad_origin.status_code == 403

        bad_host = await ac.get("/api/v1/projects", headers={"Host": "evil.example.com"})
        assert bad_host.status_code == 400

        # Render internal health-check probe Host (pod IP) is allowed ONLY on /health/live & /health/ready
        health_live = await ac.get("/health/live", headers={"Host": "10.200.1.5:10000"})
        assert health_live.status_code == 200
        api_with_probe_ip = await ac.get("/api/v1/projects", headers={"Host": "10.200.1.5:10000"})
        assert api_with_probe_ip.status_code == 400

        unauth = await ac.get("/api/v1/projects", headers={"Host": "stratum-api.onrender.com"})
        assert unauth.status_code == 401


@pytest.mark.asyncio
async def test_render_external_hostname_tls_and_truthful_503_readiness(monkeypatch) -> None:
    monkeypatch.setenv("RENDER_EXTERNAL_HOSTNAME", "stratum-m2pp.onrender.com")
    s = Settings(
        _env_file=None,
        mongodb_uri="mongodb+srv://user:pass@cluster0.abcde.mongodb.net/stratum",
    )
    assert "stratum-m2pp.onrender.com" in s.allowed_hosts
    kwargs = build_mongo_client_kwargs(s)
    assert kwargs["tls"] is True
    assert kwargs["tlsCAFile"] == certifi.where()

    # Unreachable MongoDB -> /health/ready must return 503, never fake 200
    bad_db_settings = Settings(
        _env_file=None,
        mongodb_uri="mongodb://127.0.0.1:29999",
        mongodb_timeout_ms=300,
    )
    app = create_app(bad_db_settings)
    app.state.db = DatabaseManager(bad_db_settings)
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://127.0.0.1:8000") as ac:
            r = await ac.get("/health/ready", headers={"Host": "10.200.1.5:10000"})
            assert r.status_code == 503
    finally:
        await app.state.db.close()

    # Stopped / failed embedded worker with live MongoDB -> /health/ready must return 503
    mongo_uri = os.environ.get("STRATUM_TEST_MONGODB_URI")
    if mongo_uri:
        wrk_settings = _test_settings(f"stratum_prod_rdy_{uuid4().hex[:8]}", embedded_worker_enabled=True)
        wapp = create_app(wrk_settings)
        wdb = DatabaseManager(wrk_settings)
        await wdb.startup()
        wapp.state.db = wdb
        wapp.state.worker_supervisor = EmbeddedWorkerSupervisor()
        try:
            async with AsyncClient(transport=ASGITransport(app=wapp), base_url="http://127.0.0.1:8000") as ac:
                r_w = await ac.get("/health/ready", headers={"Host": "10.200.1.5:10000"})
                assert r_w.status_code == 503
                assert r_w.json()["error"]["code"] == "worker_unavailable"
        finally:
            await wdb.client.drop_database(wrk_settings.mongodb_database)
            await wdb.close()


@pytest.mark.asyncio
async def test_embedded_worker_supervisor_recovery_and_interrupted_job() -> None:
    mongo_uri = os.environ.get("STRATUM_TEST_MONGODB_URI")
    if not mongo_uri:
        pytest.skip("Set STRATUM_TEST_MONGODB_URI to a test MongoDB server.")

    db_name = f"stratum_prod_wrk_{uuid4().hex[:8]}"
    settings = _test_settings(db_name)
    db = DatabaseManager(settings)
    await db.startup()
    try:
        # 1. Interrupted job recovery on startup/poll
        job_id = str(uuid4())
        await db.jobs.insert_one(
            {
                "_id": job_id,
                "projectId": str(uuid4()),
                "experimentId": str(uuid4()),
                "ownerId": "local-dev",
                "status": "running",
                "attemptCount": 1,
                "maxRetries": 2,
                "currentAttemptId": "att-1",
                "leaseExpiresAt": datetime.now(UTC) - timedelta(seconds=30),
            }
        )
        recovered = await recover_stale_jobs(db)
        assert recovered == 1
        requeued = await db.jobs.find_one({"_id": job_id})
        assert requeued is not None and requeued["status"] == "queued"

        # 2. Supervisor crash recovery & graceful stop
        os.environ["MONGODB_URI"] = mongo_uri
        os.environ["MONGODB_DATABASE"] = db_name
        sup = EmbeddedWorkerSupervisor(base_delay_s=0.1, max_delay_s=0.5, max_restarts=3)
        await sup.start()
        for _ in range(30):
            if sup.is_running:
                break
            await asyncio.sleep(0.1)
        assert sup.is_running
        first_pid = sup._proc.pid
        sup._proc.kill()
        for _ in range(40):
            if sup.restart_count >= 1 and sup.is_running and sup._proc.pid != first_pid:
                break
            await asyncio.sleep(0.1)
        assert sup.restart_count >= 1
        assert sup.is_running
        await sup.stop()
        assert not sup.is_running
    finally:
        os.environ.pop("MONGODB_URI", None)
        os.environ.pop("MONGODB_DATABASE", None)
        await db.client.drop_database(db_name)
        await db.close()
