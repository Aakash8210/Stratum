import base64
import hashlib
import hmac
import logging
import time
from datetime import UTC, datetime
from typing import Any
from uuid import uuid4

import httpx
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError

from stratum.db import DatabaseManager
from stratum.errors import AppError
from stratum.models import utc_iso_now

_WEBHOOK_TOLERANCE_SECONDS = 300
_LOG = logging.getLogger("stratum.users")


def _ms_to_iso(ms: Any) -> str | None:
    if isinstance(ms, (int, float)) and ms > 0:
        return datetime.fromtimestamp(ms / 1000.0, tz=UTC).isoformat()
    return None


def _parse_iso_dt(val: Any) -> datetime | None:
    if not isinstance(val, str) or not val.strip():
        return None
    try:
        dt = datetime.fromisoformat(val.strip().replace("Z", "+00:00"))
        return dt if dt.tzinfo is not None else dt.replace(tzinfo=UTC)
    except ValueError:
        return None


def _max_iso(a: str | None, b: str | None) -> str | None:
    da, db_dt = _parse_iso_dt(a), _parse_iso_dt(b)
    if da is None:
        return b
    if db_dt is None:
        return a
    return a if da >= db_dt else b


def _clean_str(val: Any, max_len: int) -> str | None:
    if not isinstance(val, str):
        return None
    s = val.strip()
    return s[:max_len] if s else None


async def sync_authenticated_user(
    db: DatabaseManager,
    *,
    clerk_user_id: str,
    name: str | None = None,
    email: str | None = None,
    profile_image_url: str | None = None,
    created_at_override: str | None = None,
    last_login_at_override: str | None = None,
    update_last_login: bool = False,
) -> dict:
    """Atomically upsert user metadata on authenticated access and enforce active status."""
    now = utc_iso_now()
    set_fields: dict[str, Any] = {"updatedAt": now}
    if last_login_at_override is not None:
        set_fields["lastLoginAt"] = last_login_at_override
    elif update_last_login:
        set_fields["lastLoginAt"] = now

    cleaned_name = _clean_str(name, 200)
    cleaned_email = _clean_str(email, 320)
    cleaned_img = _clean_str(profile_image_url, 2048)

    if cleaned_name is not None:
        set_fields["name"] = cleaned_name
    if cleaned_email is not None:
        set_fields["email"] = cleaned_email
    if cleaned_img is not None:
        set_fields["profileImageUrl"] = cleaned_img

    on_insert: dict[str, Any] = {
        "_id": str(uuid4()),
        "clerkUserId": clerk_user_id,
        "status": "active",
        "sessionStatus": "signed_out",
        "lastLogoutAt": None,
        "loginCount": 0,
        "activeSessionCount": 0,
        "createdAt": created_at_override or now,
    }
    if "lastLoginAt" not in set_fields:
        on_insert["lastLoginAt"] = last_login_at_override or now
    if "name" not in set_fields:
        on_insert["name"] = None
    if "email" not in set_fields:
        on_insert["email"] = None
    if "profileImageUrl" not in set_fields:
        on_insert["profileImageUrl"] = None

    doc = await db.users.find_one_and_update(
        {"clerkUserId": clerk_user_id},
        {"$setOnInsert": on_insert, "$set": set_fields},
        upsert=True,
        return_document=ReturnDocument.AFTER,
    )
    assert doc is not None
    if created_at_override and doc.get("createdAt") != created_at_override:
        doc = (
            await db.users.find_one_and_update(
                {"_id": doc["_id"]},
                {"$set": {"createdAt": created_at_override}},
                return_document=ReturnDocument.AFTER,
            )
            or doc
        )
    if doc.get("status") != "active":
        raise AppError(403, "account_disabled", "User account is not active.")
    return doc


async def record_login_event_if_new(
    db: DatabaseManager,
    *,
    internal_user_id: str,
    clerk_user_id: str,
    email: str | None,
    session_id: str | None,
    auth_mode: str,
    login_at: str | None = None,
) -> tuple[bool, str]:
    """Record one login_events entry per unique (clerkUserId, sessionId) pair."""
    ts = login_at or utc_iso_now()
    cleaned_sid = _clean_str(session_id, 128)
    if not cleaned_sid:
        return False, ts

    cleaned_email = _clean_str(email, 320)
    try:
        await db.login_events.insert_one(
            {
                "_id": str(uuid4()),
                "userId": internal_user_id,
                "clerkUserId": clerk_user_id,
                "email": cleaned_email,
                "sessionId": cleaned_sid,
                "authMode": auth_mode,
                "status": "active",
                "loginAt": ts,
                "logoutAt": None,
                "logoutReason": None,
                "updatedAt": utc_iso_now(),
            }
        )
        return True, ts
    except DuplicateKeyError:
        return False, ts


async def reconcile_user_session_state(db: DatabaseManager, clerk_user_id: str) -> dict | None:
    """Reconcile loginCount, activeSessionCount, sessionStatus, lastLoginAt, and lastLogoutAt."""
    user_doc = await db.users.find_one({"clerkUserId": clerk_user_id})
    if user_doc is None:
        return None

    login_count = await db.login_events.count_documents({"clerkUserId": clerk_user_id})
    active_count = await db.login_events.count_documents(
        {"clerkUserId": clerk_user_id, "logoutAt": None}
    )
    session_status = "signed_in" if active_count > 0 else "signed_out"

    best_login = user_doc.get("lastLoginAt")
    async for ev in db.login_events.find({"clerkUserId": clerk_user_id}, {"loginAt": 1}):
        best_login = _max_iso(best_login, ev.get("loginAt"))

    best_logout = user_doc.get("lastLogoutAt")
    async for ev in db.login_events.find(
        {"clerkUserId": clerk_user_id, "logoutAt": {"$ne": None}}, {"logoutAt": 1}
    ):
        best_logout = _max_iso(best_logout, ev.get("logoutAt"))

    update_fields: dict[str, Any] = {
        "loginCount": login_count,
        "activeSessionCount": active_count,
        "sessionStatus": session_status,
        "lastLogoutAt": best_logout,
        "updatedAt": utc_iso_now(),
    }
    if best_login is not None:
        update_fields["lastLoginAt"] = best_login

    return await db.users.find_one_and_update(
        {"_id": user_doc["_id"]},
        {"$set": update_fields},
        return_document=ReturnDocument.AFTER,
    )


async def record_session_end_event(
    db: DatabaseManager,
    *,
    clerk_user_id: str,
    session_id: str,
    event_type: str,
    logout_at: str | None = None,
    created_at_hint: str | None = None,
) -> dict | None:
    """Record session termination/revocation/expiration, including out-of-order webhooks."""
    now = utc_iso_now()
    ts = logout_at or now
    status_map = {
        "session.ended": "ended",
        "session.revoked": "revoked",
        "session.expired": "expired",
        "session.removed": "removed",
    }
    end_status = status_map.get(event_type, "ended")

    user_doc = await db.users.find_one({"clerkUserId": clerk_user_id})
    if user_doc is None:
        user_doc = await sync_authenticated_user(
            db, clerk_user_id=clerk_user_id, update_last_login=False
        )

    existing_ev = await db.login_events.find_one(
        {"clerkUserId": clerk_user_id, "sessionId": session_id}
    )
    if existing_ev is None:
        try:
            await db.login_events.insert_one(
                {
                    "_id": str(uuid4()),
                    "userId": user_doc["_id"],
                    "clerkUserId": clerk_user_id,
                    "email": user_doc.get("email"),
                    "sessionId": session_id,
                    "authMode": "clerk",
                    "status": end_status,
                    "loginAt": created_at_hint or ts,
                    "logoutAt": ts,
                    "logoutReason": event_type,
                    "updatedAt": now,
                }
            )
        except DuplicateKeyError:
            existing_ev = await db.login_events.find_one(
                {"clerkUserId": clerk_user_id, "sessionId": session_id}
            )

    if existing_ev is not None:
        effective_logout = _max_iso(existing_ev.get("logoutAt"), ts) or ts
        set_ev: dict[str, Any] = {"logoutAt": effective_logout, "updatedAt": now}
        if existing_ev.get("logoutAt") is None:
            set_ev["status"] = end_status
            set_ev["logoutReason"] = event_type
        await db.login_events.update_one({"_id": existing_ev["_id"]}, {"$set": set_ev})

    return await reconcile_user_session_state(db, clerk_user_id)


async def backfill_user_session_fields(db: DatabaseManager) -> int:
    """Backfill session lifecycle fields on existing users without inventing login/logout events."""
    await db.ensure_initialized()
    cursor = db.users.find(
        {
            "$or": [
                {"sessionStatus": {"$exists": False}},
                {"loginCount": {"$exists": False}},
                {"activeSessionCount": {"$exists": False}},
                {"lastLogoutAt": {"$exists": False}},
            ]
        }
    )
    updated = 0
    async for doc in cursor:
        await reconcile_user_session_state(db, doc["clerkUserId"])
        updated += 1
    return updated


async def fetch_clerk_user_profile(
    clerk_user_id: str,
    secret_key: str,
    *,
    transport: httpx.AsyncBaseTransport | None = None,
) -> dict[str, Any] | None:
    """Fetch authoritative user profile from Clerk Backend API without logging secrets."""
    if not secret_key or not clerk_user_id.startswith("user_"):
        return None
    url = f"https://api.clerk.com/v1/users/{clerk_user_id}"
    try:
        async with httpx.AsyncClient(timeout=8.0, transport=transport) as client:
            resp = await client.get(url, headers={"Authorization": f"Bearer {secret_key}"})
        if resp.status_code != 200:
            _LOG.warning("Clerk Backend API user lookup returned status %s", resp.status_code)
            return None
        data = resp.json()
    except Exception as exc:
        _LOG.warning("Clerk Backend API user lookup failed: %s", type(exc).__name__)
        return None

    if not isinstance(data, dict):
        return None
    return {
        "name": _extract_clerk_name(data),
        "email": _extract_clerk_email(data),
        "profileImageUrl": _clean_str(data.get("image_url") or data.get("profile_image_url"), 2048),
        "createdAt": _ms_to_iso(data.get("created_at")),
        "lastLoginAt": _ms_to_iso(data.get("last_sign_in_at")),
        "status": "suspended" if (data.get("banned") or data.get("locked")) else "active",
    }


def verify_clerk_webhook_signature(
    payload_bytes: bytes,
    *,
    svix_id: str | None,
    svix_timestamp: str | None,
    svix_signature: str | None,
    webhook_secret: str,
    now_epoch: float | None = None,
) -> None:
    """Verify Clerk (Svix) HMAC-SHA256 webhook signature and timestamp replay window."""
    if not webhook_secret:
        raise AppError(503, "webhook_not_configured", "Clerk webhook secret is not configured.")
    if not svix_id or not svix_timestamp or not svix_signature:
        raise AppError(401, "invalid_webhook_signature", "Missing Clerk webhook signature headers.")

    try:
        ts = int(svix_timestamp)
    except ValueError as exc:
        raise AppError(401, "invalid_webhook_signature", "Invalid webhook timestamp.") from exc

    current = now_epoch if now_epoch is not None else time.time()
    if abs(current - ts) > _WEBHOOK_TOLERANCE_SECONDS:
        raise AppError(401, "invalid_webhook_signature", "Webhook timestamp outside replay window.")

    raw_secret = webhook_secret.removeprefix("whsec_")
    try:
        key = base64.b64decode(raw_secret)
    except Exception as exc:
        raise AppError(503, "webhook_not_configured", "Invalid Clerk webhook secret format.") from exc

    signed_content = f"{svix_id}.{svix_timestamp}.".encode() + payload_bytes
    expected_sig = base64.b64encode(hmac.new(key, signed_content, hashlib.sha256).digest()).decode("utf-8")

    candidates = []
    for part in svix_signature.split(" "):
        if "," in part:
            ver, sig = part.split(",", 1)
            if ver == "v1":
                candidates.append(sig)

    if not any(hmac.compare_digest(expected_sig, cand) for cand in candidates):
        raise AppError(401, "invalid_webhook_signature", "Webhook signature verification failed.")


def _extract_clerk_email(data: dict[str, Any]) -> str | None:
    primary_id = data.get("primary_email_address_id")
    addresses = data.get("email_addresses")
    if isinstance(addresses, list):
        for entry in addresses:
            if isinstance(entry, dict) and entry.get("id") == primary_id:
                return _clean_str(entry.get("email_address"), 320)
        for entry in addresses:
            if isinstance(entry, dict) and isinstance(entry.get("email_address"), str):
                return _clean_str(entry.get("email_address"), 320)
    return _clean_str(data.get("email"), 320)


def _extract_clerk_name(data: dict[str, Any]) -> str | None:
    first = _clean_str(data.get("first_name"), 100) or ""
    last = _clean_str(data.get("last_name"), 100) or ""
    full = f"{first} {last}".strip()
    if full:
        return full[:200]
    return _clean_str(data.get("username"), 200)


_SESSION_END_EVENTS = frozenset(
    {"session.ended", "session.revoked", "session.expired", "session.removed"}
)


async def apply_clerk_webhook_event(
    db: DatabaseManager,
    event_type: str,
    data: dict[str, Any],
) -> dict | None:
    """Synchronize safe user metadata and session lifecycle from a verified Clerk webhook payload."""
    if event_type == "session.created":
        session_id = _clean_str(data.get("id"), 128)
        clerk_user_id = _clean_str(data.get("user_id"), 128)
        if not session_id or not clerk_user_id:
            raise AppError(400, "invalid_webhook_payload", "Clerk session or user id missing.")
        login_at = _ms_to_iso(data.get("created_at")) or _ms_to_iso(data.get("last_active_at")) or utc_iso_now()
        user_doc = await sync_authenticated_user(
            db, clerk_user_id=clerk_user_id, update_last_login=False
        )
        await record_login_event_if_new(
            db,
            internal_user_id=user_doc["_id"],
            clerk_user_id=clerk_user_id,
            email=user_doc.get("email"),
            session_id=session_id,
            auth_mode="clerk",
            login_at=login_at,
        )
        return await reconcile_user_session_state(db, clerk_user_id)

    if event_type in _SESSION_END_EVENTS:
        session_id = _clean_str(data.get("id"), 128)
        clerk_user_id = _clean_str(data.get("user_id"), 128)
        if not session_id or not clerk_user_id:
            raise AppError(400, "invalid_webhook_payload", "Clerk session or user id missing.")
        logout_at = (
            _ms_to_iso(data.get("updated_at"))
            or _ms_to_iso(data.get("expire_at"))
            or utc_iso_now()
        )
        created_hint = _ms_to_iso(data.get("created_at"))
        return await record_session_end_event(
            db,
            clerk_user_id=clerk_user_id,
            session_id=session_id,
            event_type=event_type,
            logout_at=logout_at,
            created_at_hint=created_hint,
        )

    clerk_user_id = _clean_str(data.get("id"), 128)
    if not clerk_user_id:
        raise AppError(400, "invalid_webhook_payload", "Clerk user id missing in webhook event.")

    now = utc_iso_now()
    if event_type == "user.deleted":
        return await db.users.find_one_and_update(
            {"clerkUserId": clerk_user_id},
            {
                "$setOnInsert": {
                    "_id": str(uuid4()),
                    "clerkUserId": clerk_user_id,
                    "name": None,
                    "email": None,
                    "profileImageUrl": None,
                    "createdAt": now,
                    "lastLoginAt": now,
                },
                "$set": {"status": "deleted", "updatedAt": now},
            },
            upsert=True,
            return_document=ReturnDocument.AFTER,
        )

    if event_type in ("user.created", "user.updated"):
        status = "suspended" if (data.get("banned") or data.get("locked")) else "active"
        email = _extract_clerk_email(data)
        name = _extract_clerk_name(data)
        image_url = _clean_str(data.get("image_url") or data.get("profile_image_url"), 2048)

        set_fields: dict[str, Any] = {"status": status, "updatedAt": now}
        if name is not None:
            set_fields["name"] = name
        if email is not None:
            set_fields["email"] = email
        if image_url is not None:
            set_fields["profileImageUrl"] = image_url

        on_insert: dict[str, Any] = {
            "_id": str(uuid4()),
            "clerkUserId": clerk_user_id,
            "createdAt": now,
            "lastLoginAt": now,
        }
        if "name" not in set_fields:
            on_insert["name"] = None
        if "email" not in set_fields:
            on_insert["email"] = None
        if "profileImageUrl" not in set_fields:
            on_insert["profileImageUrl"] = None

        return await db.users.find_one_and_update(
            {"clerkUserId": clerk_user_id},
            {"$setOnInsert": on_insert, "$set": set_fields},
            upsert=True,
            return_document=ReturnDocument.AFTER,
        )

    return None


async def sync_existing_owners_to_users(db: DatabaseManager) -> int:
    """Backfill distinct ownerId values from existing resource collections into users safely."""
    await db.ensure_initialized()
    owner_ids: set[str] = set()
    for col in (db.projects, db.experiments, db.ml_datasets, db.reports):
        vals = await col.distinct("ownerId")
        for v in vals:
            if isinstance(v, str) and v.strip():
                owner_ids.add(v.strip())

    synced = 0
    for oid in sorted(owner_ids):
        existing = await db.users.find_one({"clerkUserId": oid})
        if existing is None:
            await sync_authenticated_user(db, clerk_user_id=oid, update_last_login=False)
            synced += 1
    return synced


async def backfill_clerk_users(
    db: DatabaseManager,
    secret_key: str,
    *,
    transport: httpx.AsyncBaseTransport | None = None,
) -> int:
    """Backfill missing profile metadata for existing Clerk users via Clerk Backend API."""
    if not secret_key:
        return 0
    await db.ensure_initialized()
    cursor = db.users.find({"clerkUserId": {"$regex": "^user_"}, "email": None})
    updated = 0
    async for doc in cursor:
        profile = await fetch_clerk_user_profile(
            doc["clerkUserId"], secret_key, transport=transport
        )
        if not profile:
            continue
        await sync_authenticated_user(
            db,
            clerk_user_id=doc["clerkUserId"],
            name=profile.get("name"),
            email=profile.get("email"),
            profile_image_url=profile.get("profileImageUrl"),
            created_at_override=profile.get("createdAt"),
            last_login_at_override=profile.get("lastLoginAt"),
            update_last_login=False,
        )
        updated += 1
    return updated
