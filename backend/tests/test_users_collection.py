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

from stratum.auth import AuthenticatedUser, _sync_user_if_db_ready
from stratum.config import Settings
from stratum.db import DatabaseManager
from stratum.main import create_app
from stratum.users import (
    backfill_clerk_users,
    backfill_user_session_fields,
    reconcile_user_session_state,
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


@pytest.mark.asyncio
async def test_login_events_deduplication_and_repeated_login() -> None:
    import asyncio
    from types import SimpleNamespace

    mongo_uri = os.environ.get("STRATUM_TEST_MONGODB_URI")
    if not mongo_uri:
        pytest.skip("Set STRATUM_TEST_MONGODB_URI to a test MongoDB server.")

    db_name = f"stratum_login_ev_{uuid4().hex[:8]}"
    settings = Settings(_env_file=None, mongodb_uri=mongo_uri, mongodb_database=db_name, auth_mode="local_dev")
    db = DatabaseManager(settings)
    await db.startup()

    def _make_request() -> SimpleNamespace:
        return SimpleNamespace(app=SimpleNamespace(state=SimpleNamespace(db=db, settings=settings)))

    try:
        req = _make_request()
        u_s1 = AuthenticatedUser(
            user_id="user_login_test_1",
            session_id="sess_001",
            name="Linus Torvalds",
            email="linus@example.com",
            auth_mode="clerk",
        )

        # 1. First sign-in records 1 login_event and 1 user doc.
        await _sync_user_if_db_ready(req, u_s1)
        user_1 = await db.users.find_one({"clerkUserId": "user_login_test_1"})
        assert user_1 is not None
        first_login_at = user_1["lastLoginAt"]
        assert await db.users.count_documents({"clerkUserId": "user_login_test_1"}) == 1
        assert await db.login_events.count_documents({"clerkUserId": "user_login_test_1"}) == 1

        # 2. Page refresh / token refresh / restart (cleared in-memory cache) with SAME session_id must NOT duplicate.
        req_restart = _make_request()
        await asyncio.sleep(0.02)
        await _sync_user_if_db_ready(req_restart, u_s1)
        user_same = await db.users.find_one({"clerkUserId": "user_login_test_1"})
        assert user_same is not None and user_same["lastLoginAt"] == first_login_at
        assert await db.login_events.count_documents({"clerkUserId": "user_login_test_1"}) == 1

        # 3. Repeated logout & login (new session_id) records a new login_event & updates lastLoginAt.
        await asyncio.sleep(0.02)
        u_s2 = u_s1.model_copy(update={"session_id": "sess_002"})
        await asyncio.gather(
            _sync_user_if_db_ready(_make_request(), u_s2),
            _sync_user_if_db_ready(_make_request(), u_s2),
        )
        user_2 = await db.users.find_one({"clerkUserId": "user_login_test_1"})
        assert user_2 is not None
        assert user_2["_id"] == user_1["_id"]
        assert user_2["lastLoginAt"] > first_login_at
        assert await db.users.count_documents({"clerkUserId": "user_login_test_1"}) == 1
        assert await db.login_events.count_documents({"clerkUserId": "user_login_test_1"}) == 2
    finally:
        await db.client.drop_database(db_name)
        await db.close()


@pytest.mark.asyncio
async def test_session_lifecycle_webhooks_concurrent_out_of_order_and_reconciliation() -> None:
    mongo_uri = os.environ.get("STRATUM_TEST_MONGODB_URI")
    if not mongo_uri:
        pytest.skip("Set STRATUM_TEST_MONGODB_URI to a test MongoDB server.")

    db_name = f"stratum_sess_life_{uuid4().hex[:8]}"
    webhook_secret = "whsec_" + base64.b64encode(b"stratum-test-session-webhook-key").decode("utf-8")
    settings = Settings(
        _env_file=None,
        mongodb_uri=mongo_uri,
        mongodb_database=db_name,
        auth_mode="local_dev",
        clerk_webhook_secret=webhook_secret,
    )
    app = create_app(settings)
    db = DatabaseManager(settings)
    await db.startup()
    app.state.db = db

    async def _post_wh(client: AsyncClient, ev_type: str, data: dict, msg_id: str) -> None:
        payload = json.dumps({"type": ev_type, "data": data}).encode("utf-8")
        ts = str(int(time.time()))
        sig = _sign_svix(payload, webhook_secret, msg_id, ts)
        r = await client.post(
            "/api/v1/webhooks/clerk",
            content=payload,
            headers={"svix-id": msg_id, "svix-timestamp": ts, "svix-signature": sig},
        )
        assert r.status_code == 200, r.text

    try:
        uid = "user_multi_dev_1"
        await sync_authenticated_user(
            db, clerk_user_id=uid, email="multi@example.com", name="Multi Device"
        )

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://testserver") as client:
            # 1. Two concurrent devices sign in (sess_d1, sess_d2) + duplicate session.created
            await _post_wh(client, "session.created", {"id": "sess_d1", "user_id": uid, "created_at": 1700001000000}, "m1")
            await _post_wh(client, "session.created", {"id": "sess_d1", "user_id": uid, "created_at": 1700001000000}, "m2")
            await _post_wh(client, "session.created", {"id": "sess_d2", "user_id": uid, "created_at": 1700002000000}, "m3")

            u = await db.users.find_one({"clerkUserId": uid})
            assert u is not None
            assert u["sessionStatus"] == "signed_in"
            assert u["loginCount"] == 2
            assert u["activeSessionCount"] == 2
            assert u["lastLogoutAt"] is None

            # 2. Device 1 signs out -> Device 2 still active -> stays signed_in
            await _post_wh(client, "session.ended", {"id": "sess_d1", "user_id": uid, "updated_at": 1700003000000}, "m4")
            u = await db.users.find_one({"clerkUserId": uid})
            assert u["sessionStatus"] == "signed_in"
            assert u["activeSessionCount"] == 1
            assert u["loginCount"] == 2
            assert u["lastLogoutAt"] is not None

            # 3. Device 2 revoked + duplicate revoke -> now signed_out, activeSessionCount == 0
            await _post_wh(client, "session.revoked", {"id": "sess_d2", "user_id": uid, "updated_at": 1700004000000}, "m5")
            await _post_wh(client, "session.revoked", {"id": "sess_d2", "user_id": uid, "updated_at": 1700004000000}, "m6")
            u = await db.users.find_one({"clerkUserId": uid})
            assert u["sessionStatus"] == "signed_out"
            assert u["activeSessionCount"] == 0
            assert u["loginCount"] == 2
            last_login_before_ooo = u["lastLoginAt"]

            # 4. Out-of-order: session.expired arrives BEFORE session.created for sess_ooo (older timestamp)
            await _post_wh(
                client,
                "session.expired",
                {"id": "sess_ooo", "user_id": uid, "created_at": 1700000500000, "updated_at": 1700000600000},
                "m7",
            )
            await _post_wh(
                client,
                "session.created",
                {"id": "sess_ooo", "user_id": uid, "created_at": 1700000500000},
                "m8",
            )
            u = await db.users.find_one({"clerkUserId": uid})
            assert u["sessionStatus"] == "signed_out"  # must NOT revive ended session
            assert u["activeSessionCount"] == 0
            assert u["loginCount"] == 3
            assert u["lastLoginAt"] == last_login_before_ooo  # never moves backwards!

            # 5. Interrupted write reconciliation heals stale user counters
            await db.users.update_one(
                {"_id": u["_id"]},
                {"$set": {"loginCount": 99, "activeSessionCount": 5, "sessionStatus": "signed_in"}},
            )
            healed = await reconcile_user_session_state(db, uid)
            assert healed is not None
            assert healed["loginCount"] == 3
            assert healed["activeSessionCount"] == 0
            assert healed["sessionStatus"] == "signed_out"

            # 6. Backfill without inventing events
            await db.users.update_one(
                {"_id": u["_id"]},
                {"$unset": {"sessionStatus": "", "loginCount": "", "activeSessionCount": "", "lastLogoutAt": ""}},
            )
            assert await backfill_user_session_fields(db) >= 1
            bf = await db.users.find_one({"_id": u["_id"]})
            assert bf["loginCount"] == 3 and bf["activeSessionCount"] == 0 and bf["sessionStatus"] == "signed_out"
    finally:
        await db.client.drop_database(db_name)
        await db.close()
