import asyncio
import os
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from uuid import uuid4

import httpx
import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from pymongo import AsyncMongoClient

from stratum.auth import safe_user_artifact_root
from stratum.config import Settings
from stratum.main import create_app


def _make_rsa_keypair():
    priv = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    return priv, priv.public_key()


def _sign_token(priv, *, sub: str, iss: str, azp: str = "http://127.0.0.1:5173", exp_delta_s: int = 300):
    now = datetime.now(UTC)
    payload = {
        "sub": sub,
        "iss": iss,
        "azp": azp,
        "email": f"{sub}@example.com",
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(seconds=exp_delta_s)).timestamp()),
    }
    return jwt.encode(payload, priv, algorithm="RS256", headers={"kid": "test-kid"})


def _clerk_settings(uri: str, db_name: str, *, max_projects: int = 25, rate_limit: int = 120) -> Settings:
    return Settings(
        mongodb_uri=uri,
        mongodb_database=db_name,
        mongodb_timeout_ms=2000,
        auth_mode="clerk",
        clerk_publishable_key="pk_test_example",
        clerk_issuer="https://clerk.stratum.test",
        clerk_jwks_url="https://clerk.stratum.test/.well-known/jwks.json",
        clerk_authorized_parties=("http://127.0.0.1:5173",),
        max_projects_per_user=max_projects,
        rate_limit_per_minute=rate_limit,
    )


def test_safe_user_artifact_root_isolates_users(tmp_path):
    r1 = safe_user_artifact_root(tmp_path, "user_alice")
    r2 = safe_user_artifact_root(tmp_path, "user_bob")
    r_trav = safe_user_artifact_root(tmp_path, "../../etc/passwd")
    assert r1 != r2
    assert r1.is_relative_to(tmp_path.resolve())
    assert r_trav.is_relative_to(tmp_path.resolve())


async def test_clerk_mode_fails_closed_without_config_or_token():
    # Missing issuer/jwks fails closed with 503
    bad_settings = Settings(
        _env_file=None,  # type: ignore[call-arg]
        mongodb_uri="mongodb://127.0.0.1:59999",
        mongodb_database="unused",
        auth_mode="clerk",
    )
    app = create_app(bad_settings)
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
        r_no_hdr = await client.get("/api/v1/projects")
        assert r_no_hdr.status_code == 401
        r_with_hdr = await client.get("/api/v1/projects", headers={"Authorization": "Bearer abc"})
        assert r_with_hdr.status_code == 503


async def test_clerk_jwt_verification_rejects_expired_wrong_issuer_and_azp():
    priv, pub = _make_rsa_keypair()
    iss = "https://clerk.stratum.test"
    settings = _clerk_settings("mongodb://127.0.0.1:59999", "unused")
    app = create_app(settings)
    app.state.jwk_client = SimpleNamespace(get_signing_key_from_jwt=lambda _tok: SimpleNamespace(key=pub))
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
        expired = _sign_token(priv, sub="user_a", iss=iss, exp_delta_s=-60)
        assert (await client.get("/api/v1/projects", headers={"Authorization": f"Bearer {expired}"})).status_code == 401

        wrong_iss = _sign_token(priv, sub="user_a", iss="https://evil.example")
        assert (await client.get("/api/v1/projects", headers={"Authorization": f"Bearer {wrong_iss}"})).status_code == 401

        wrong_azp = _sign_token(priv, sub="user_a", iss=iss, azp="https://evil.origin")
        assert (await client.get("/api/v1/projects", headers={"Authorization": f"Bearer {wrong_azp}"})).status_code == 401


@pytest.mark.integration
async def test_multi_user_isolation_legacy_claim_and_quotas():
    uri = os.getenv("STRATUM_TEST_MONGODB_URI")
    if not uri:
        pytest.skip("Set STRATUM_TEST_MONGODB_URI to a test MongoDB server.")

    db_name = f"stratum_auth_test_{uuid4().hex}"
    priv, pub = _make_rsa_keypair()
    iss = "https://clerk.stratum.test"
    alice_tok = _sign_token(priv, sub="user_alice", iss=iss)
    bob_tok = _sign_token(priv, sub="user_bob", iss=iss)

    settings = _clerk_settings(uri, db_name, max_projects=2, rate_limit=100)
    app = create_app(settings)
    app.state.jwk_client = SimpleNamespace(get_signing_key_from_jwt=lambda _tok: SimpleNamespace(key=pub))

    async with AsyncMongoClient(uri, serverSelectionTimeoutMS=2000) as mongo_client:
        await mongo_client.admin.command("ping")
        try:
            # Seed a legacy unowned project before app requests
            legacy_id = str(uuid4())
            await mongo_client[db_name]["projects"].insert_one(
                {
                    "_id": legacy_id,
                    "name": "Legacy Project",
                    "description": "Unowned",
                    "createdAt": "2026-12-01T00:00:00Z",
                    "updatedAt": "2026-12-01T00:00:00Z",
                }
            )

            async with app.router.lifespan_context(app):
                transport = httpx.ASGITransport(app=app)
                async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
                    # Neither Alice nor Bob sees legacy unowned project
                    assert (await client.get("/api/v1/projects", headers={"Authorization": f"Bearer {alice_tok}"})).json()["total"] == 0
                    assert (await client.get("/api/v1/projects", headers={"Authorization": f"Bearer {bob_tok}"})).json()["total"] == 0

                    # Alice creates a project and an architecture
                    p_res = await client.post(
                        "/api/v1/projects",
                        headers={"Authorization": f"Bearer {alice_tok}"},
                        json={"name": "Alice Service"},
                    )
                    assert p_res.status_code == 201
                    pid = p_res.json()["id"]

                    # Bob cannot read, rename, delete, or list Alice's project
                    assert (await client.get(f"/api/v1/projects/{pid}", headers={"Authorization": f"Bearer {bob_tok}"})).status_code == 404
                    assert (await client.patch(f"/api/v1/projects/{pid}", headers={"Authorization": f"Bearer {bob_tok}"}, json={"name": "Hacked"})).status_code == 404
                    assert (await client.delete(f"/api/v1/projects/{pid}", headers={"Authorization": f"Bearer {bob_tok}"})).status_code == 404
                    assert (await client.get(f"/api/v1/projects/{pid}/architectures", headers={"Authorization": f"Bearer {bob_tok}"})).status_code == 404

                    # Alice hits max_projects_per_user=2 quota
                    assert (await client.post("/api/v1/projects", headers={"Authorization": f"Bearer {alice_tok}"}, json={"name": "Alice 2"})).status_code == 201
                    quota_res = await client.post("/api/v1/projects", headers={"Authorization": f"Bearer {alice_tok}"}, json={"name": "Alice 3"})
                    assert quota_res.status_code == 429

                    # Explicit legacy ownership assignment to Bob exposes Legacy Project ONLY to Bob
                    await mongo_client[db_name]["projects"].update_many(
                        {"ownerId": {"$exists": False}},
                        {"$set": {"ownerId": "user_bob"}},
                    )
                    bob_list = (await client.get("/api/v1/projects", headers={"Authorization": f"Bearer {bob_tok}"})).json()
                    assert [p["id"] for p in bob_list["items"]] == [legacy_id]
                    assert (await client.get(f"/api/v1/projects/{legacy_id}", headers={"Authorization": f"Bearer {alice_tok}"})).status_code == 404

                    # Concurrent quota enforcement: Bob has max_projects=2 and 1 legacy project -> 1 slot left.
                    # Sending 4 concurrent POST /projects must allow only 1 (201) and reject 3 (429).
                    conc_resps = await asyncio.gather(
                        *[
                            client.post(
                                "/api/v1/projects",
                                headers={"Authorization": f"Bearer {bob_tok}"},
                                json={"name": f"Bob Concurrent {i}"},
                            )
                            for i in range(4)
                        ]
                    )
                    statuses = sorted(r.status_code for r in conc_resps)
                    assert statuses == [201, 429, 429, 429]
        finally:
            await mongo_client.drop_database(db_name)
