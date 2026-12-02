from pymongo import ASCENDING, DESCENDING, AsyncMongoClient
from pymongo.asynchronous.collection import AsyncCollection
from pymongo.errors import CollectionInvalid, PyMongoError

from infrasim.config import Settings

PROJECTS_SCHEMA = {
    "$jsonSchema": {
        "bsonType": "object",
        "required": ["_id", "name", "description", "createdAt", "updatedAt"],
        "additionalProperties": False,
        "properties": {
            "_id": {"bsonType": "string", "minLength": 36, "maxLength": 36},
            "name": {"bsonType": "string", "minLength": 1, "maxLength": 120},
            "description": {"bsonType": "string", "maxLength": 2000},
            "createdAt": {"bsonType": "string"},
            "updatedAt": {"bsonType": "string"},
        },
    }
}


class DatabaseManager:
    def __init__(self, settings: Settings):
        self.settings = settings
        self.client: AsyncMongoClient = AsyncMongoClient(
            settings.mongodb_uri,
            serverSelectionTimeoutMS=settings.mongodb_timeout_ms,
            connectTimeoutMS=settings.mongodb_timeout_ms,
            socketTimeoutMS=settings.mongodb_timeout_ms,
        )
        self.db = self.client[settings.mongodb_database]
        self.projects: AsyncCollection = self.db["projects"]
        self.architecture_versions: AsyncCollection = self.db["architecture_versions"]
        self.scenario_versions: AsyncCollection = self.db["scenario_versions"]
        self.experiments: AsyncCollection = self.db["experiments"]
        self.simulation_results: AsyncCollection = self.db["simulation_results"]
        self.jobs: AsyncCollection = self.db["jobs"]
        self.job_attempts: AsyncCollection = self.db["job_attempts"]
        self.worker_leases: AsyncCollection = self.db["worker_leases"]
        self._initialized = False

    async def ensure_initialized(self) -> None:
        if self._initialized:
            return
        try:
            await self.db.create_collection("projects", validator=PROJECTS_SCHEMA)
        except CollectionInvalid:
            await self.db.command({"collMod": "projects", "validator": PROJECTS_SCHEMA})
        await self.projects.create_index([("createdAt", DESCENDING), ("_id", DESCENDING)])
        await self.architecture_versions.create_index(
            [("projectId", ASCENDING), ("version", DESCENDING)], unique=True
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
        self._initialized = True

    async def startup(self) -> None:
        try:
            await self.ensure_initialized()
        except PyMongoError:
            pass

    async def ping(self) -> None:
        await self.client.admin.command("ping")
        await self.ensure_initialized()

    async def close(self) -> None:
        await self.client.close()
