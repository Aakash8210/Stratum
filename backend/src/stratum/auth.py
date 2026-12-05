import asyncio
import hashlib
import logging
import time
from collections import deque
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path
from typing import TYPE_CHECKING, Literal
from urllib.parse import urlparse
from uuid import uuid4

import jwt
from fastapi import Request
from pydantic import BaseModel
from pymongo import ReturnDocument
from pymongo.asynchronous.collection import AsyncCollection

if TYPE_CHECKING:
    from stratum.db import DatabaseManager

from stratum.config import Settings
from stratum.errors import AppError

_LOOPBACK_HOSTS = frozenset({"127.0.0.1", "localhost", "::1", "testserver"})
_JWK_CLIENTS: dict[str, jwt.PyJWKClient] = {}
_LOG = logging.getLogger("stratum.auth")


class AuthenticatedUser(BaseModel):
    user_id: str
    internal_user_id: str | None = None
    session_id: str | None = None
    name: str | None = None
    email: str | None = None
    profile_image_url: str | None = None
    status: str = "active"
    auth_mode: Literal["local_dev", "clerk"]


def _get_jwk_client(jwks_url: str) -> jwt.PyJWKClient:
    client = _JWK_CLIENTS.get(jwks_url)
    if client is None:
        client = jwt.PyJWKClient(jwks_url, cache_keys=True)
        _JWK_CLIENTS[jwks_url] = client
    return client


def verify_clerk_token(
    token: str,
    settings: Settings,
    jwk_client: object | None = None,
) -> AuthenticatedUser:
    if not settings.clerk_issuer or not settings.clerk_jwks_url:
        raise AppError(
            503,
            "auth_not_configured",
            "Clerk authentication is not configured on the server.",
        )

    client = jwk_client or _get_jwk_client(settings.clerk_jwks_url)
    try:
        signing_key = client.get_signing_key_from_jwt(token)  # type: ignore[attr-defined]
        claims = jwt.decode(
            token,
            signing_key.key,
            algorithms=["RS256"],
            issuer=settings.clerk_issuer,
            options={"require": ["exp", "sub", "iss"]},
            leeway=10,
        )
    except jwt.ExpiredSignatureError as exc:
        _LOG.warning("Clerk JWT verification failed: expired")
        raise AppError(401, "token_expired", "Authentication token has expired.") from exc
    except jwt.InvalidIssuerError as exc:
        _LOG.warning("Clerk JWT verification failed: invalid issuer")
        raise AppError(401, "invalid_issuer", "Token issuer does not match configuration.") from exc
    except jwt.PyJWTError as exc:
        _LOG.warning("Clerk JWT verification failed: %s", type(exc).__name__)
        raise AppError(401, "invalid_token", "Invalid authentication token.") from exc

    if settings.clerk_authorized_parties:
        azp = claims.get("azp")
        if azp not in settings.clerk_authorized_parties:
            raise AppError(401, "invalid_authorized_party", "Token authorized party is not allowed.")

    sub = claims.get("sub")
    if not isinstance(sub, str) or not sub.strip():
        raise AppError(401, "invalid_token", "Token subject is missing.")

    email = claims.get("email")
    name = claims.get("name")
    if not isinstance(name, str) or not name.strip():
        first = claims.get("given_name") if isinstance(claims.get("given_name"), str) else ""
        last = claims.get("family_name") if isinstance(claims.get("family_name"), str) else ""
        combined = f"{first} {last}".strip()
        name = combined or None
    picture = claims.get("picture") if isinstance(claims.get("picture"), str) else claims.get("image_url")
    sid = claims.get("sid") if isinstance(claims.get("sid"), str) else None
    return AuthenticatedUser(
        user_id=sub.strip(),
        session_id=sid,
        name=name.strip() if isinstance(name, str) and name.strip() else None,
        email=email if isinstance(email, str) else None,
        profile_image_url=picture if isinstance(picture, str) else None,
        auth_mode="clerk",
    )


def _enforce_rate_limit(request: Request, user_id: str, limit_per_min: int) -> None:
    buckets: dict[str, deque[float]] | None = getattr(request.app.state, "rate_buckets", None)
    if buckets is None:
        buckets = {}
        request.app.state.rate_buckets = buckets

    now = time.monotonic()
    cutoff = now - 60.0
    if len(buckets) > 1000:
        stale = [uid for uid, dq in buckets.items() if not dq or dq[-1] < cutoff]
        for uid in stale:
            del buckets[uid]
    q = buckets.setdefault(user_id, deque())
    while q and q[0] < cutoff:
        q.popleft()
    if len(q) >= limit_per_min:
        raise AppError(429, "rate_limit_exceeded", "Per-user API rate limit exceeded. Try again shortly.")
    q.append(now)


async def _sync_user_if_db_ready(request: Request, user: AuthenticatedUser) -> AuthenticatedUser:
    db = getattr(request.app.state, "db", None)
    if db is None or getattr(db, "users", None) is None:
        return user
    from pymongo.errors import PyMongoError

    from stratum.models import utc_iso_now
    from stratum.users import (
        fetch_clerk_user_profile,
        reconcile_user_session_state,
        record_login_event_if_new,
        sync_authenticated_user,
    )

    settings: Settings = getattr(request.app.state, "settings", None) or db.settings
    cache: dict[str, tuple[str | None, float]] | None = getattr(
        request.app.state, "user_sync_cache", None
    )
    if cache is None:
        cache = {}
        request.app.state.user_sync_cache = cache

    now_mono = time.monotonic()
    cached_entry = cache.get(user.user_id)
    session_changed = cached_entry is None or (
        user.session_id is not None and cached_entry[0] != user.session_id
    )
    cache_expired = cached_entry is None or (now_mono - cached_entry[1]) > 300.0

    try:
        await db.ensure_initialized()
        existing = await db.users.find_one({"clerkUserId": user.user_id})
        if existing is not None and existing.get("status") != "active":
            raise AppError(403, "account_disabled", "User account is not active.")

        needs_clerk_fetch = (
            user.auth_mode == "clerk"
            and bool(settings.clerk_secret_key)
            and (
                existing is None
                or existing.get("email") is None
                or session_changed
                or cache_expired
            )
        )
        if existing is not None and not needs_clerk_fetch and not session_changed:
            return user.model_copy(
                update={
                    "internal_user_id": existing["_id"],
                    "name": existing.get("name") or user.name,
                    "email": existing.get("email") or user.email,
                    "profile_image_url": existing.get("profileImageUrl") or user.profile_image_url,
                    "status": existing.get("status", "active"),
                }
            )

        name = user.name
        email = user.email
        image_url = user.profile_image_url
        created_override: str | None = None
        last_login_override: str | None = None

        if needs_clerk_fetch:
            profile = await fetch_clerk_user_profile(user.user_id, settings.clerk_secret_key)
            if profile:
                name = profile.get("name") or name
                email = profile.get("email") or email
                image_url = profile.get("profileImageUrl") or image_url
                created_override = profile.get("createdAt")
                last_login_override = profile.get("lastLoginAt")

        doc = await sync_authenticated_user(
            db,
            clerk_user_id=user.user_id,
            name=name,
            email=email,
            profile_image_url=image_url,
            created_at_override=created_override,
            last_login_at_override=last_login_override if existing is None else None,
            update_last_login=False,
        )
        if user.session_id:
            prev_login = doc.get("lastLoginAt") or ""
            candidate_login = (
                last_login_override
                if last_login_override and last_login_override > prev_login
                else utc_iso_now()
            )
            is_new_login, recorded_ts = await record_login_event_if_new(
                db,
                internal_user_id=doc["_id"],
                clerk_user_id=user.user_id,
                email=doc.get("email"),
                session_id=user.session_id,
                auth_mode=user.auth_mode,
                login_at=candidate_login,
            )
            if is_new_login:
                doc = (
                    await reconcile_user_session_state(db, user.user_id)
                    or doc
                )
        cache[user.user_id] = (user.session_id, now_mono)
    except PyMongoError:
        return user

    return user.model_copy(
        update={
            "internal_user_id": doc["_id"],
            "name": doc.get("name") or user.name,
            "email": doc.get("email") or user.email,
            "profile_image_url": doc.get("profileImageUrl") or user.profile_image_url,
            "status": doc.get("status", "active"),
        }
    )


async def get_current_user(request: Request) -> AuthenticatedUser:
    settings: Settings = getattr(request.app.state, "settings", None) or request.app.state.db.settings
    auth_header = request.headers.get("authorization", "")
    jwk_client = getattr(request.app.state, "jwk_client", None)

    if settings.auth_mode == "clerk":
        if not auth_header.startswith("Bearer "):
            raise AppError(401, "authentication_required", "Authentication required.")
        token = auth_header[7:].strip()
        if not token:
            raise AppError(401, "authentication_required", "Bearer token is empty.")
        user = verify_clerk_token(token, settings, jwk_client=jwk_client)
        _enforce_rate_limit(request, user.user_id, settings.rate_limit_per_minute)
        return await _sync_user_if_db_ready(request, user)

    # Explicit loopback-only offline development mode
    host_header = request.headers.get("host", "")
    hostname = (urlparse(f"//{host_header}").hostname or "").lower()
    if hostname not in _LOOPBACK_HOSTS:
        raise AppError(
            403,
            "loopback_only_dev_mode",
            "Offline local_dev mode is restricted to loopback hosts.",
        )

    user = AuthenticatedUser(
        user_id="local-dev",
        name="Local Developer",
        email="local-dev@stratum.local",
        auth_mode="local_dev",
    )
    _enforce_rate_limit(request, user.user_id, settings.rate_limit_per_minute)
    return await _sync_user_if_db_ready(request, user)


def user_quota_lock(request: Request, user_id: str) -> asyncio.Lock:
    locks: dict[str, asyncio.Lock] | None = getattr(request.app.state, "quota_locks", None)
    if locks is None:
        locks = {}
        request.app.state.quota_locks = locks
    lock = locks.get(user_id)
    if lock is None:
        lock = asyncio.Lock()
        locks[user_id] = lock
    return lock


def safe_user_artifact_root(base_root: Path, user_id: str) -> Path:
    digest = hashlib.sha256(user_id.encode("utf-8")).hexdigest()[:16]
    user_root = (base_root / digest).resolve()
    if not user_root.is_relative_to(base_root.resolve()):
        raise AppError(400, "invalid_artifact_path", "Resolved user artifact path is invalid.")
    user_root.mkdir(parents=True, exist_ok=True)
    return user_root


@asynccontextmanager
async def atomic_quota_reservation(
    db: "DatabaseManager",
    *,
    owner_id: str,
    resource: str,
    target_collection: AsyncCollection,
    quota_filter: dict,
    limit: int,
    message: str,
    ttl_seconds: float = 120.0,
) -> AsyncIterator[None]:
    """Reserve a per-user quota slot atomically in MongoDB with crash recovery and reconciliation."""
    counter_id = f"{resource}:{owner_id}"
    now = time.time()

    await db.quota_counters.update_one(
        {"_id": counter_id},
        {
            "$setOnInsert": {
                "_id": counter_id,
                "ownerId": owner_id,
                "resource": resource,
                "activeCount": 0,
                "version": 0,
                "reservations": [],
                "updatedAt": now,
            }
        },
        upsert=True,
    )
    # Crash recovery: drop expired in-flight reservations from crashed processes.
    pull_res = await db.quota_counters.update_one(
        {"_id": counter_id},
        {"$pull": {"reservations": {"expiresAt": {"$lt": now}}}},
    )
    # Reconcile ground-truth count ONLY when an expired reservation was purged (crash recovery)
    # or on initial counter creation, guarded by optimistic version check so concurrent commits
    # can never have their activeCount overwritten by a stale count_documents() read.
    counter_doc = await db.quota_counters.find_one({"_id": counter_id})
    if counter_doc is not None and (
        pull_res.modified_count > 0
        or (counter_doc.get("version", 0) == 0 and not counter_doc.get("reservations"))
        or (not counter_doc.get("reservations") and counter_doc.get("activeCount", 0) >= limit)
    ):
        expected_version = counter_doc.get("version", 0)
        actual_count = await target_collection.count_documents(quota_filter)
        await db.quota_counters.update_one(
            {"_id": counter_id, "version": expected_version, "reservations": {"$size": 0}},
            {"$set": {"activeCount": actual_count, "updatedAt": now}, "$inc": {"version": 1}},
        )

    reservation_id = str(uuid4())
    reserved = await db.quota_counters.find_one_and_update(
        {
            "_id": counter_id,
            "$expr": {
                "$lt": [
                    {"$add": ["$activeCount", {"$size": {"$ifNull": ["$reservations", []]}}]},
                    limit,
                ]
            },
        },
        {
            "$push": {"reservations": {"id": reservation_id, "expiresAt": now + ttl_seconds}},
            "$inc": {"version": 1},
            "$set": {"updatedAt": now},
        },
        return_document=ReturnDocument.AFTER,
    )
    if reserved is None:
        raise AppError(429, "quota_exceeded", message)

    try:
        yield
    except BaseException:
        await db.quota_counters.update_one(
            {"_id": counter_id},
            {
                "$pull": {"reservations": {"id": reservation_id}},
                "$inc": {"version": 1},
                "$set": {"updatedAt": time.time()},
            },
        )
        raise
    else:
        await db.quota_counters.update_one(
            {"_id": counter_id, "reservations.id": reservation_id},
            {
                "$pull": {"reservations": {"id": reservation_id}},
                "$inc": {"activeCount": 1, "version": 1},
                "$set": {"updatedAt": time.time()},
            },
        )


async def insert_with_user_quota(
    collection: AsyncCollection,
    doc: dict,
    *,
    quota_filter: dict,
    limit: int,
    message: str,
) -> None:
    """Fallback helper for unit tests without DatabaseManager."""
    await collection.insert_one(doc)
    if await collection.count_documents(quota_filter) > limit:
        await collection.delete_one({"_id": doc["_id"]})
        raise AppError(429, "quota_exceeded", message)
