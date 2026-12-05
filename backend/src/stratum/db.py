import logging
from typing import Any

import certifi
from pymongo import ASCENDING, DESCENDING, AsyncMongoClient
from pymongo.asynchronous.collection import AsyncCollection
from pymongo.errors import CollectionInvalid, PyMongoError

from stratum.config import Settings, is_remote_mongodb_uri

_LOG = logging.getLogger("stratum.db")

PROJECTS_SCHEMA = {
    "$jsonSchema": {
        "bsonType": "object",
        "required": ["_id", "name", "description", "createdAt", "updatedAt"],
        "additionalProperties": False,
        "properties": {
            "_id": {"bsonType": "string", "minLength": 36, "maxLength": 36},
            "ownerId": {"bsonType": "string", "minLength": 1, "maxLength": 128},
            "name": {"bsonType": "string", "minLength": 1, "maxLength": 120},
            "description": {"bsonType": "string", "maxLength": 2000},
            "createdAt": {"bsonType": "string"},
            "updatedAt": {"bsonType": "string"},
        },
    }
}

USERS_SCHEMA = {
    "$jsonSchema": {
        "bsonType": "object",
        "required": ["_id", "clerkUserId", "status", "createdAt", "lastLoginAt"],
        "additionalProperties": False,
        "properties": {
            "_id": {"bsonType": "string", "minLength": 36, "maxLength": 36},
            "clerkUserId": {"bsonType": "string", "minLength": 1, "maxLength": 128},
            "name": {"bsonType": ["string", "null"], "maxLength": 200},
            "email": {"bsonType": ["string", "null"], "maxLength": 320},
            "profileImageUrl": {"bsonType": ["string", "null"], "maxLength": 2048},
            "status": {"enum": ["active", "suspended", "deleted"]},
            "sessionStatus": {"enum": ["signed_in", "signed_out"]},
            "lastLogoutAt": {"bsonType": ["string", "null"]},
            "loginCount": {"bsonType": ["int", "long"], "minimum": 0},
            "activeSessionCount": {"bsonType": ["int", "long"], "minimum": 0},
            "createdAt": {"bsonType": "string"},
            "lastLoginAt": {"bsonType": "string"},
            "updatedAt": {"bsonType": "string"},
        },
    }
}

LOGIN_EVENTS_SCHEMA = {
    "$jsonSchema": {
        "bsonType": "object",
        "required": ["_id", "userId", "clerkUserId", "sessionId", "loginAt"],
        "additionalProperties": False,
        "properties": {
            "_id": {"bsonType": "string", "minLength": 36, "maxLength": 36},
            "userId": {"bsonType": "string", "minLength": 36, "maxLength": 36},
            "clerkUserId": {"bsonType": "string", "minLength": 1, "maxLength": 128},
            "email": {"bsonType": ["string", "null"], "maxLength": 320},
            "sessionId": {"bsonType": "string", "minLength": 1, "maxLength": 128},
            "authMode": {"bsonType": "string", "maxLength": 32},
            "status": {"enum": ["active", "ended", "revoked", "expired", "removed"]},
            "loginAt": {"bsonType": "string"},
            "logoutAt": {"bsonType": ["string", "null"]},
            "logoutReason": {"bsonType": ["string", "null"], "maxLength": 64},
            "updatedAt": {"bsonType": "string"},
        },
    }
}


def build_mongo_client_kwargs(settings: Settings) -> dict[str, Any]:
    """Build PyMongo client options compatible with both local mongod and Atlas M0."""
    remote = is_remote_mongodb_uri(settings.mongodb_uri)
    kwargs: dict[str, Any] = {
        "serverSelectionTimeoutMS": settings.mongodb_timeout_ms,
        "connectTimeoutMS": settings.mongodb_timeout_ms,
        "socketTimeoutMS": max(settings.mongodb_timeout_ms, 15000) if remote else settings.mongodb_timeout_ms,
        "maxPoolSize": settings.mongodb_max_pool_size,
        "retryWrites": True,
        "appname": "stratum-backend",
    }
    lower_uri = settings.mongodb_uri.lower()
    if lower_uri.startswith("mongodb+srv://") or "tls=true" in lower_uri or "ssl=true" in lower_uri:
        kwargs["tls"] = True
        kwargs["tlsCAFile"] = certifi.where()
    return kwargs


class DatabaseManager:
    def __init__(self, settings: Settings):
        self.settings = settings
        self.client: AsyncMongoClient = AsyncMongoClient(
            settings.mongodb_uri,
            **build_mongo_client_kwargs(settings),
        )
        self.db = self.client[settings.mongodb_database]
        self.projects: AsyncCollection = self.db["projects"]
        self.architecture_versions: AsyncCollection = self.db["architecture_versions"]
        self.architecture_drafts: AsyncCollection = self.db["architecture_drafts"]
        self.scenario_versions: AsyncCollection = self.db["scenario_versions"]
        self.experiments: AsyncCollection = self.db["experiments"]
        self.simulation_results: AsyncCollection = self.db["simulation_results"]
        self.jobs: AsyncCollection = self.db["jobs"]
        self.job_attempts: AsyncCollection = self.db["job_attempts"]
        self.worker_leases: AsyncCollection = self.db["worker_leases"]
        self.pricing_catalogs: AsyncCollection = self.db["pricing_catalogs"]
        self.ml_datasets: AsyncCollection = self.db["ml_datasets"]
        self.ml_models: AsyncCollection = self.db["ml_models"]
        self.ml_predictions: AsyncCollection = self.db["ml_predictions"]
        self.optimization_studies: AsyncCollection = self.db["optimization_studies"]
        self.comparisons: AsyncCollection = self.db["comparisons"]
        self.reports: AsyncCollection = self.db["reports"]
        self.quota_counters: AsyncCollection = self.db["quota_counters"]
        self.users: AsyncCollection = self.db["users"]
        self.login_events: AsyncCollection = self.db["login_events"]
        self._initialized = False

    async def ensure_initialized(self) -> None:
        if self._initialized:
            return
        for col_name, schema in (
            ("projects", PROJECTS_SCHEMA),
            ("users", USERS_SCHEMA),
            ("login_events", LOGIN_EVENTS_SCHEMA),
        ):
            try:
                await self.db.create_collection(col_name, validator=schema)
            except CollectionInvalid:
                try:
                    info_res = await self.db.command("listCollections", filter={"name": col_name})
                    batch = info_res.get("cursor", {}).get("firstBatch", [])
                    existing_props = set(
                        batch[0]
                        .get("options", {})
                        .get("validator", {})
                        .get("$jsonSchema", {})
                        .get("properties", {})
                        .keys()
                    ) if batch else set()
                    new_props = set(schema.get("$jsonSchema", {}).get("properties", {}).keys())
                    if existing_props - new_props:
                        _LOG.info("Preserving superset validator on %s (skipping downgrade).", col_name)
                    elif existing_props != new_props:
                        await self.db.command({"collMod": col_name, "validator": schema})
                except PyMongoError as exc:
                    _LOG.warning("Skipping collMod validator update on %s: %s", col_name, type(exc).__name__)
        await self.users.create_index([("clerkUserId", ASCENDING)], unique=True)
        await self.users.create_index([("email", ASCENDING)], sparse=True)
        await self.users.create_index([("status", ASCENDING)])
        await self.login_events.create_index(
            [("clerkUserId", ASCENDING), ("sessionId", ASCENDING)], unique=True
        )
        await self.login_events.create_index([("clerkUserId", ASCENDING), ("loginAt", DESCENDING)])
        await self.login_events.create_index([("clerkUserId", ASCENDING), ("logoutAt", ASCENDING)])
        await self.login_events.create_index([("userId", ASCENDING), ("loginAt", DESCENDING)])
        await self.projects.create_index([("createdAt", DESCENDING), ("_id", DESCENDING)])
        await self.architecture_versions.create_index(
            [("projectId", ASCENDING), ("version", DESCENDING)], unique=True
        )
        await self.architecture_drafts.create_index(
            [("projectId", ASCENDING), ("ownerId", ASCENDING)], unique=True
        )
        await self.scenario_versions.create_index(
            [("projectId", ASCENDING), ("scenarioId", ASCENDING), ("version", DESCENDING)],
            unique=True,
        )
        await self.scenario_versions.create_index(
            [("projectId", ASCENDING), ("createdAt", DESCENDING)]
        )
        await self.experiments.create_index([("projectId", ASCENDING), ("createdAt", DESCENDING)])
        await self.experiments.create_index([("jobId", ASCENDING)], unique=True, sparse=True)
        await self.simulation_results.create_index([("experimentId", ASCENDING)], unique=True)
        await self.jobs.create_index([("status", ASCENDING), ("priority", DESCENDING), ("createdAt", ASCENDING)])
        await self.jobs.create_index(
            [("idempotencyKey", ASCENDING)], unique=True, sparse=True
        )
        await self.jobs.create_index([("status", ASCENDING), ("leaseExpiresAt", ASCENDING)])
        await self.job_attempts.create_index([("jobId", ASCENDING), ("attemptNumber", DESCENDING)])
        await self.pricing_catalogs.create_index(
            [("catalogId", ASCENDING), ("version", DESCENDING)], unique=True
        )
        await self.ml_datasets.create_index([("createdAt", DESCENDING)])
        await self.ml_models.create_index([("createdAt", DESCENDING)])
        await self.ml_predictions.create_index([("createdAt", DESCENDING)])
        await self.projects.create_index([("ownerId", ASCENDING), ("updatedAt", DESCENDING)])
        await self.optimization_studies.create_index([("projectId", ASCENDING), ("createdAt", DESCENDING)])
        await self.comparisons.create_index([("ownerId", ASCENDING), ("projectId", ASCENDING), ("createdAt", DESCENDING)])
        await self.reports.create_index([("ownerId", ASCENDING), ("projectId", ASCENDING), ("createdAt", DESCENDING)])
        await self.ml_datasets.create_index([("ownerId", ASCENDING), ("createdAt", DESCENDING)])
        await self.ml_models.create_index([("ownerId", ASCENDING), ("createdAt", DESCENDING)])
        await self.ml_predictions.create_index([("ownerId", ASCENDING), ("projectId", ASCENDING), ("createdAt", DESCENDING)])
        await self.jobs.create_index([("ownerId", ASCENDING), ("status", ASCENDING)])
        self._initialized = True

    async def startup(self) -> None:
        try:
            await self.ensure_initialized()
            from stratum.users import (
                backfill_clerk_users,
                backfill_user_session_fields,
                sync_existing_owners_to_users,
            )

            await sync_existing_owners_to_users(self)
            await backfill_user_session_fields(self)
            if self.settings.clerk_secret_key:
                await backfill_clerk_users(self, self.settings.clerk_secret_key)
        except PyMongoError:
            pass

    async def ping(self) -> None:
        await self.client.admin.command("ping")
        await self.ensure_initialized()

    async def close(self) -> None:
        await self.client.close()
