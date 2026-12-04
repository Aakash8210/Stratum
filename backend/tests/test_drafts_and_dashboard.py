import os
from types import SimpleNamespace
from uuid import uuid4

import httpx
import pytest
from pymongo import AsyncMongoClient
from test_auth_and_isolation import _clerk_settings, _make_rsa_keypair, _sign_token

from stratum.main import create_app


@pytest.mark.integration
async def test_draft_autosave_conflict_isolation_and_dashboard_summary():
    uri = os.getenv("STRATUM_TEST_MONGODB_URI")
    if not uri:
        pytest.skip("Set STRATUM_TEST_MONGODB_URI to a test MongoDB server.")

    db_name = f"stratum_draft_test_{uuid4().hex}"
    priv, pub = _make_rsa_keypair()
    iss = "https://clerk.stratum.test"
    alice_tok = _sign_token(priv, sub="user_alice", iss=iss)
    bob_tok = _sign_token(priv, sub="user_bob", iss=iss)

    settings = _clerk_settings(uri, db_name)
    app = create_app(settings)
    app.state.jwk_client = SimpleNamespace(get_signing_key_from_jwt=lambda _t: SimpleNamespace(key=pub))

    async with AsyncMongoClient(uri, serverSelectionTimeoutMS=2000) as mongo_client:
        await mongo_client.admin.command("ping")
        try:
            async with app.router.lifespan_context(app):
                transport = httpx.ASGITransport(app=app)
                async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
                    p = (
                        await client.post(
                            "/api/v1/projects",
                            headers={"Authorization": f"Bearer {alice_tok}"},
                            json={"name": "Draft Test Service", "description": "Checkout"},
                        )
                    ).json()
                    pid = p["id"]

                    # Initial draft is None
                    d0 = await client.get(
                        f"/api/v1/projects/{pid}/draft",
                        headers={"Authorization": f"Bearer {alice_tok}"},
                    )
                    assert d0.status_code == 200
                    assert d0.json()["draft"] is None

                    # Save draft revision 1
                    d1 = await client.put(
                        f"/api/v1/projects/{pid}/draft",
                        headers={"Authorization": f"Bearer {alice_tok}"},
                        json={
                            "name": "Working Draft",
                            "nodes": [{"id": "src-1", "type": "traffic_source", "rate_rps": 10}],
                            "edges": [],
                            "expectedRevision": 0,
                        },
                    )
                    assert d1.status_code == 200
                    assert d1.json()["draft"]["revision"] == 1

                    # Update draft to revision 2
                    d2 = await client.put(
                        f"/api/v1/projects/{pid}/draft",
                        headers={"Authorization": f"Bearer {alice_tok}"},
                        json={
                            "name": "Working Draft v2",
                            "nodes": [{"id": "src-1", "type": "traffic_source", "rate_rps": 25}],
                            "edges": [],
                            "expectedRevision": 1,
                        },
                    )
                    assert d2.status_code == 200
                    assert d2.json()["draft"]["revision"] == 2

                    # Stale tab with expectedRevision=1 receives 409 draft_conflict
                    conflict = await client.put(
                        f"/api/v1/projects/{pid}/draft",
                        headers={"Authorization": f"Bearer {alice_tok}"},
                        json={"name": "Stale Edit", "nodes": [], "edges": [], "expectedRevision": 1},
                    )
                    assert conflict.status_code == 409
                    assert conflict.json()["error"]["code"] == "draft_conflict"

                    # Bob cannot read or overwrite Alice's draft
                    assert (
                        await client.get(
                            f"/api/v1/projects/{pid}/draft",
                            headers={"Authorization": f"Bearer {bob_tok}"},
                        )
                    ).status_code == 404

                    # Dashboard summary shows Alice's project & active draft, empty for Bob
                    alice_sum = (
                        await client.get(
                            "/api/v1/dashboard/summary",
                            headers={"Authorization": f"Bearer {alice_tok}"},
                        )
                    ).json()
                    assert len(alice_sum["projects"]) == 1
                    assert len(alice_sum["activeDrafts"]) == 1
                    assert alice_sum["activeDrafts"][0]["name"] == "Working Draft v2"

                    bob_sum = (
                        await client.get(
                            "/api/v1/dashboard/summary",
                            headers={"Authorization": f"Bearer {bob_tok}"},
                        )
                    ).json()
                    assert bob_sum["projects"] == []
                    assert bob_sum["activeDrafts"] == []

                    # Delete draft
                    del_res = await client.delete(
                        f"/api/v1/projects/{pid}/draft",
                        headers={"Authorization": f"Bearer {alice_tok}"},
                    )
                    assert del_res.status_code == 204
        finally:
            await mongo_client.drop_database(db_name)
