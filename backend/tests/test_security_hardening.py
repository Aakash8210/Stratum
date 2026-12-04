import asyncio
import multiprocessing
import os
import time
from pathlib import Path
from uuid import uuid4

import pytest
from httpx import ASGITransport, AsyncClient

from stratum.auth import atomic_quota_reservation, insert_with_user_quota
from stratum.config import Settings
from stratum.db import DatabaseManager
from stratum.errors import AppError
from stratum.main import create_app
from stratum.ml.pipeline import load_verified_model_bundle
from stratum.ml_routes import _safe_artifact_path
from stratum.reporting import export_report_html, sanitize_csv_cell


@pytest.mark.asyncio
async def test_security_headers_and_no_store_on_api() -> None:
    app = create_app(Settings(auth_mode="local_dev", mongodb_timeout_ms=250))
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://testserver") as client:
        resp = await client.get("/api/v1/auth/config")
    assert resp.status_code == 200
    assert resp.headers.get("x-content-type-options") == "nosniff"
    assert resp.headers.get("x-frame-options") == "DENY"
    assert resp.headers.get("referrer-policy") == "no-referrer"
    assert resp.headers.get("permissions-policy") == "camera=(), microphone=(), geolocation=()"
    assert resp.headers.get("cross-origin-opener-policy") == "same-origin"
    assert "default-src 'none'" in resp.headers.get("content-security-policy", "")
    assert resp.headers.get("cache-control") == "no-store"


def test_path_traversal_and_tampered_model_rejected(tmp_path: Path) -> None:
    user_root = tmp_path / "user_a"
    user_root.mkdir()
    outside = tmp_path / "secret.joblib"
    outside.write_bytes(b"malicious")

    with pytest.raises(AppError) as exc_info:
        _safe_artifact_path(user_root, str(outside))
    assert exc_info.value.status_code == 400

    valid_bundle = user_root / "model_1.joblib"
    valid_bundle.write_bytes(b"tampered")
    with pytest.raises(ValueError, match="checksum mismatch"):
        load_verified_model_bundle(valid_bundle, "0" * 64)


def test_report_html_xss_and_csv_formula_neutralized() -> None:
    assert sanitize_csv_cell("=HYPERLINK(\"http://evil\")").startswith("'")
    assert sanitize_csv_cell("-42.5") == "-42.5"

    html_doc = export_report_html(
        {
            "createdAt": "2026-12-04T00:00:00Z",
            "project": {"id": "p1", "name": '<script>alert("xss")</script>'},
            "architecture": {
                "version": 1,
                "name": '<img src=x onerror=alert(1)>',
                "nodes": [{"id": "<svg/onload=alert(1)>", "type": "app_server"}],
            },
            "experiment": {"id": "e1", "seed": 42, "engineVersion": "0.1.0", "inputHash": "abc123"},
            "result": {
                "generated": 10,
                "successful": 10,
                "rejected": 0,
                "failed": 0,
                "timed_out": 0,
                "unfinished": 0,
                "throughput_rps": 10.0,
                "mean_latency_s": 0.05,
                "p95_latency_s": 0.1,
                "components": {},
                "bottlenecks": [
                    {
                        "severity": "high",
                        "title": "<b>Spike</b>",
                        "explanation": "<script>steal()</script>",
                    }
                ],
                "cost_estimate": {"monthly_estimated_cost": "100.00", "currency": "USD"},
            },
        }
    )
    assert "<script>alert" not in html_doc
    assert "<svg/onload" not in html_doc
    assert "&lt;script&gt;alert" in html_doc


@pytest.mark.asyncio
async def test_insert_with_user_quota_rolls_back_concurrent_excess() -> None:
    class FakeCollection:
        def __init__(self) -> None:
            self.docs: dict[str, dict] = {}

        async def insert_one(self, doc: dict) -> None:
            self.docs[doc["_id"]] = doc

        async def count_documents(self, filt: dict) -> int:
            return sum(1 for d in self.docs.values() if d.get("ownerId") == filt["ownerId"])

        async def delete_one(self, filt: dict) -> None:
            self.docs.pop(filt["_id"], None)

    col = FakeCollection()

    async def attempt(i: int) -> str:
        try:
            await insert_with_user_quota(
                col,  # type: ignore[arg-type]
                {"_id": f"doc-{i}", "ownerId": "u1"},
                quota_filter={"ownerId": "u1"},
                limit=2,
                message="Quota exceeded",
            )
            return "ok"
        except AppError as exc:
            return f"err:{exc.status_code}"

    results = await asyncio.gather(*(attempt(i) for i in range(5)))
    assert len(col.docs) <= 2
    assert results.count("err:429") >= 3


def _multiprocess_quota_worker(mongo_uri: str, db_name: str, owner_id: str, limit: int, barrier: object, q: object) -> None:
    async def run() -> str:
        db = DatabaseManager(Settings(mongodb_uri=mongo_uri, mongodb_database=db_name))
        try:
            barrier.wait(timeout=10)  # type: ignore[attr-defined]
            async with atomic_quota_reservation(
                db,
                owner_id=owner_id,
                resource="projects",
                target_collection=db.projects,
                quota_filter={"ownerId": owner_id},
                limit=limit,
                message="Quota exceeded",
            ):
                await db.projects.insert_one({"_id": str(uuid4()), "ownerId": owner_id})
            return "ok"
        except AppError as exc:
            return f"err:{exc.status_code}"
        finally:
            await db.close()

    q.put(asyncio.run(run()))  # type: ignore[attr-defined]


@pytest.mark.asyncio
async def test_multiprocess_atomic_quota_and_crash_recovery() -> None:
    mongo_uri = os.environ.get("STRATUM_TEST_MONGODB_URI")
    if not mongo_uri:
        pytest.skip("Set STRATUM_TEST_MONGODB_URI to a test MongoDB server.")

    db_name = f"stratum_quota_mp_{uuid4().hex[:8]}"
    owner_id = f"mp-user-{uuid4().hex[:6]}"
    ctx = multiprocessing.get_context("spawn")
    barrier = ctx.Barrier(6)
    q = ctx.Queue()
    procs = [
        ctx.Process(
            target=_multiprocess_quota_worker,
            args=(mongo_uri, db_name, owner_id, 3, barrier, q),
        )
        for _ in range(6)
    ]
    for p in procs:
        p.start()
    for p in procs:
        p.join(timeout=15)
        assert p.exitcode == 0

    results = [q.get(timeout=5) for _ in range(6)]
    assert results.count("ok") == 3
    assert results.count("err:429") == 3

    db = DatabaseManager(Settings(mongodb_uri=mongo_uri, mongodb_database=db_name))
    try:
        assert await db.projects.count_documents({"ownerId": owner_id}) == 3

        # Crash recovery + reconciliation: inject expired reservation and stale activeCount,
        # delete 1 project, and verify next reservation purges & reconciles to 2 -> allows 1 more.
        await db.projects.delete_one({"ownerId": owner_id})
        await db.quota_counters.update_one(
            {"_id": f"projects:{owner_id}"},
            {
                "$set": {
                    "activeCount": 99,
                    "reservations": [{"id": "crashed-1", "expiresAt": time.time() - 10}],
                }
            },
        )
        async with atomic_quota_reservation(
            db,
            owner_id=owner_id,
            resource="projects",
            target_collection=db.projects,
            quota_filter={"ownerId": owner_id},
            limit=3,
            message="Quota exceeded",
        ):
            await db.projects.insert_one({"_id": str(uuid4()), "ownerId": owner_id})
        assert await db.projects.count_documents({"ownerId": owner_id}) == 3
    finally:
        await db.client.drop_database(db_name)
        await db.close()
