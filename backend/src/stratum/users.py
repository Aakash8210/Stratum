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

from stratum.db import DatabaseManager
from stratum.errors import AppError
from stratum.models import utc_iso_now

_WEBHOOK_TOLERANCE_SECONDS = 300
_LOG = logging.getLogger("stratum.users")


def _ms_to_iso(ms: Any) -> str | None:
    if isinstance(ms, (int, float)) and ms > 0:
        return datetime.fromtimestamp(ms / 1000.0, tz=UTC).isoformat()
    return None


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


async def apply_clerk_webhook_event(
    db: DatabaseManager,
    event_type: str,
    data: dict[str, Any],
) -> dict | None:
    """Synchronize safe user metadata from a verified Clerk webhook payload."""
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
