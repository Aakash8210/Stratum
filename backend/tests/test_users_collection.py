import base64
import hashlib
import hmac
import json
import os
import time
from uuid import uuid4

import httpx
import pytest
from httpx import ASGITransport, AsyncClient
from pymongo.errors import WriteError

from stratum.config import Settings
from stratum.db import DatabaseManager
from stratum.main import create_app
from stratum.users import (
    backfill_clerk_users,
    sync_authenticated_user,
    sync_existing_owners_to_users,
)


def _sign_svix(payload: bytes, secret: str, msg_id: str, ts: str) -> str:
    raw = base64.b64decode(secret.removeprefix("whsec_"))
    signed = f"{msg_id}.{ts}.".encode() + payload
    sig = base64.b64encode(hmac.new(raw, signed, hashlib.sha256).digest()).decode("utf-8")
    return f"v1,{sig}"


@pytest.mark.asyncio
async def test_users_collection_sync_schema_webhook_and_status_enforcement() -> None:
    mongo_uri = os.environ.get("STRATUM_TEST_MONGODB_URI")
    if not mongo_uri:
        pytest.skip("Set STRATUM_TEST_MONGODB_URI to a test MongoDB server.")

    db_name = f"stratum_users_test_{uuid4().hex[:8]}"
    webhook_secret = "whsec_" + base64.b64encode(b"stratum-test-webhook-secret-key").decode("utf-8")
    settings = Settings(
        mongodb_uri=mongo_uri,
        mongodb_database=db_name,
        auth_mode="local_dev",
        clerk_webhook_secret=webhook_secret,
    )
    app = create_app(settings)

    db = DatabaseManager(settings)
    app.state.db = db
    try:
        await db.startup()
        if True:
            # 1. Pre-existing project owner is synced safely without changing ownerId.
            legacy_owner = "user_legacy_123"
            await db.projects.insert_one(
                {
                    "_id": str(uuid4()),
                    "ownerId": legacy_owner,
                    "name": "Legacy Project",
                    "description": "",
                    "createdAt": "2026-12-01T00:00:00Z",
                    "updatedAt": "2026-12-01T00:00:00Z",
                }
            )
            added = await sync_existing_owners_to_users(db)
            assert added == 1
            assert await sync_existing_owners_to_users(db) == 0
            assert await db.users.count_documents({"clerkUserId": legacy_owner}) == 1

            # 2. Schema validator rejects credentials/tokens in users collection.
            with pytest.raises(WriteError):
                await db.users.insert_one(
                    {
                        "_id": str(uuid4()),
                        "clerkUserId": "bad_user",
                        "status": "active",
                        "createdAt": "2026-12-04T00:00:00Z",
                        "lastLoginAt": "2026-12-04T00:00:00Z",
                        "passwordHash": "forbidden",
                    }
                )

            async with AsyncClient(transport=ASGITransport(app=app), base_url="http://testserver") as client:
                # 3. Authenticated access syncs local-dev user and /auth/me exposes safe metadata.
                me1 = await client.get("/api/v1/auth/me")
                assert me1.status_code == 200
                body1 = me1.json()
                assert body1["userId"] == "local-dev"
                assert body1["internalUserId"]
                assert body1["status"] == "active"

                me2 = await client.get("/api/v1/auth/me")
                assert me2.status_code == 200
                assert me2.json()["internalUserId"] == body1["internalUserId"]
                assert await db.users.count_documents({"clerkUserId": "local-dev"}) == 1

                # 4. Clerk webhook: reject invalid signature, accept valid user.created/updated/deleted.
                bad_wh = await client.post("/api/v1/webhooks/clerk", json={"type": "user.created", "data": {"id": "u1"}})
                assert bad_wh.status_code == 401

                ev_payload = json.dumps(
                    {
                        "type": "user.created",
                        "data": {
                            "id": "user_clerk_99",
                            "first_name": "Ada",
                            "last_name": "Lovelace",
                            "primary_email_address_id": "em_1",
                            "email_addresses": [{"id": "em_1", "email_address": "ada@example.com"}],
                            "image_url": "https://img.clerk.com/ada.png",
                        },
                    }
                ).encode("utf-8")
                ts = str(int(time.time()))
                msg_id = "msg_1"
                sig = _sign_svix(ev_payload, webhook_secret, msg_id, ts)
                good_wh = await client.post(
                    "/api/v1/webhooks/clerk",
                    content=ev_payload,
                    headers={"svix-id": msg_id, "svix-timestamp": ts, "svix-signature": sig},
                )
                assert good_wh.status_code == 200
                synced = await db.users.find_one({"clerkUserId": "user_clerk_99"})
                assert synced is not None
                assert synced["name"] == "Ada Lovelace"
                assert synced["email"] == "ada@example.com"
                assert synced["profileImageUrl"] == "https://img.clerk.com/ada.png"
                assert synced["status"] == "active"

                # 5. Suspended user is blocked from authenticated endpoints.
                await db.users.update_one({"clerkUserId": "local-dev"}, {"$set": {"status": "suspended"}})
                blocked = await client.get("/api/v1/auth/me")
                assert blocked.status_code == 403
    finally:
        await db.client.drop_database(db_name)
        await db.close()


@pytest.mark.asyncio
async def test_clerk_backend_api_backfill_and_non_null_preservation() -> None:
    mongo_uri = os.environ.get("STRATUM_TEST_MONGODB_URI")
    if not mongo_uri:
        pytest.skip("Set STRATUM_TEST_MONGODB_URI to a test MongoDB server.")

    db_name = f"stratum_users_bf_{uuid4().hex[:8]}"
    settings = Settings(mongodb_uri=mongo_uri, mongodb_database=db_name, auth_mode="local_dev")
    db = DatabaseManager(settings)
    try:
        await db.ensure_initialized()
        seeded = await sync_authenticated_user(db, clerk_user_id="user_abc123", update_last_login=False)
        internal_id = seeded["_id"]
        assert seeded["email"] is None

        def handler(request: httpx.Request) -> httpx.Response:
            assert request.headers["authorization"] == "Bearer sk_test_mock"
            return httpx.Response(
                200,
                json={
                    "id": "user_abc123",
                    "first_name": "Grace",
                    "last_name": "Hopper",
                    "primary_email_address_id": "em_1",
                    "email_addresses": [{"id": "em_1", "email_address": "grace@example.com"}],
                    "image_url": "https://img.clerk.com/grace.png",
                    "created_at": 1700000000000,
                    "last_sign_in_at": 1700005000000,
                },
            )

        updated = await backfill_clerk_users(
            db, "sk_test_mock", transport=httpx.MockTransport(handler)
        )
        assert updated == 1

        doc = await db.users.find_one({"clerkUserId": "user_abc123"})
        assert doc is not None
        assert doc["_id"] == internal_id
        assert doc["name"] == "Grace Hopper"
        assert doc["email"] == "grace@example.com"
        assert doc["profileImageUrl"] == "https://img.clerk.com/grace.png"
        expected_login = doc["lastLoginAt"]

        # Ordinary API sync without new login must not overwrite valid metadata with None or bump lastLoginAt.
        await sync_authenticated_user(
            db,
            clerk_user_id="user_abc123",
            name=None,
            email=None,
            profile_image_url=None,
            update_last_login=False,
        )
        after = await db.users.find_one({"clerkUserId": "user_abc123"})
        assert after is not None
        assert after["email"] == "grace@example.com"
        assert after["lastLoginAt"] == expected_login
    finally:
        await db.client.drop_database(db_name)
        await db.close()
