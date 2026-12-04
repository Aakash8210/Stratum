from datetime import UTC, datetime, timedelta
from uuid import uuid4

from pymongo import ASCENDING, DESCENDING, ReturnDocument
from pymongo.errors import DuplicateKeyError

from stratum.db import DatabaseManager

GLOBAL_LEASE_ID = "global_simulation_worker"
DEFAULT_LEASE_TTL_S = 15.0
MAX_QUEUE_DEPTH = 100


def utc_now() -> datetime:
    return datetime.now(UTC)


class WorkerLeaseManager:
    """Singleton global worker coordination using atomic MongoDB leases and fencing tokens."""

    def __init__(self, db: DatabaseManager, worker_id: str, lease_ttl_s: float = DEFAULT_LEASE_TTL_S):
        self.db = db
        self.worker_id = worker_id
        self.lease_ttl_s = lease_ttl_s
        self.fencing_token: int | None = None

    async def acquire(self) -> int | None:
        now = utc_now()
        expires = now + timedelta(seconds=self.lease_ttl_s)
        doc = await self.db.worker_leases.find_one_and_update(
            {
                "_id": GLOBAL_LEASE_ID,
                "$or": [
                    {"ownerId": self.worker_id},
                    {"leaseExpiresAt": {"$lte": now}},
                ],
            },
            {
                "$set": {
                    "ownerId": self.worker_id,
                    "leaseExpiresAt": expires,
                    "heartbeatAt": now,
                },
                "$inc": {"fencingToken": 1},
            },
            return_document=ReturnDocument.AFTER,
        )
        if doc is not None:
            self.fencing_token = int(doc["fencingToken"])
            return self.fencing_token

        existing = await self.db.worker_leases.find_one({"_id": GLOBAL_LEASE_ID})
        if existing is None:
            try:
                await self.db.worker_leases.insert_one(
                    {
                        "_id": GLOBAL_LEASE_ID,
                        "ownerId": self.worker_id,
                        "fencingToken": 1,
                        "leaseExpiresAt": expires,
                        "heartbeatAt": now,
                    }
                )
                self.fencing_token = 1
                return 1
            except DuplicateKeyError:
                return None
        return None

    async def renew(self) -> bool:
        if self.fencing_token is None:
            return False
        now = utc_now()
        expires = now + timedelta(seconds=self.lease_ttl_s)
        doc = await self.db.worker_leases.find_one_and_update(
            {
                "_id": GLOBAL_LEASE_ID,
                "ownerId": self.worker_id,
                "fencingToken": self.fencing_token,
            },
            {"$set": {"leaseExpiresAt": expires, "heartbeatAt": now}},
            return_document=ReturnDocument.AFTER,
        )
        return doc is not None

    async def release(self) -> None:
        if self.fencing_token is None:
            return
        await self.db.worker_leases.update_one(
            {
                "_id": GLOBAL_LEASE_ID,
                "ownerId": self.worker_id,
                "fencingToken": self.fencing_token,
            },
            {"$set": {"leaseExpiresAt": utc_now()}},
        )
        self.fencing_token = None


async def recover_stale_jobs(db: DatabaseManager) -> int:
    """Requeue or fail jobs whose worker lease has expired."""
    now = utc_now()
    recovered = 0
    cursor = db.jobs.find(
        {
            "status": {"$in": ["running", "cancellation_requested"]},
            "leaseExpiresAt": {"$lte": now},
        }
    )
    async for job in cursor:
        attempt_count = job.get("attemptCount", 0)
        max_retries = job.get("maxRetries", 2)
        if job["status"] == "cancellation_requested":
            new_status = "cancelled"
            err = {"code": "cancelled", "message": "Job cancelled after lease expiration."}
        elif attempt_count < max_retries:
            new_status = "queued"
            err = None
        else:
            new_status = "failed"
            err = {"code": "lease_expired", "message": "Job exceeded max retries after lease expiration."}

        updated = await db.jobs.find_one_and_update(
            {
                "_id": job["_id"],
                "status": job["status"],
                "currentAttemptId": job.get("currentAttemptId"),
            },
            {
                "$set": {
                    "status": new_status,
                    "workerId": None,
                    "leaseExpiresAt": None,
                    "error": err,
                    "updatedAt": now,
                }
            },
            return_document=ReturnDocument.AFTER,
        )
        if updated is not None:
            recovered += 1
            await db.experiments.update_one(
                {"_id": job["experimentId"], "status": {"$in": ["running", "cancellation_requested"]}},
                {"$set": {"status": new_status, "error": err, "updatedAt": now}},
            )
    return recovered


async def claim_next_job(
    db: DatabaseManager,
    worker_id: str,
    fencing_token: int,
    lease_ttl_s: float = DEFAULT_LEASE_TTL_S,
) -> dict | None:
    await recover_stale_jobs(db)
    now = utc_now()
    expires = now + timedelta(seconds=lease_ttl_s)
    attempt_id = str(uuid4())

    job = await db.jobs.find_one_and_update(
        {"status": "queued"},
        {
            "$set": {
                "status": "running",
                "workerId": worker_id,
                "fencingToken": fencing_token,
                "currentAttemptId": attempt_id,
                "leaseExpiresAt": expires,
                "heartbeatAt": now,
                "updatedAt": now,
            },
            "$inc": {"attemptCount": 1},
        },
        sort=[("priority", DESCENDING), ("createdAt", ASCENDING)],
        return_document=ReturnDocument.AFTER,
    )
    if job is None:
        return None

    await db.job_attempts.insert_one(
        {
            "_id": attempt_id,
            "jobId": job["_id"],
            "experimentId": job["experimentId"],
            **({"ownerId": job["ownerId"]} if job.get("ownerId") else {}),
            "attemptNumber": job["attemptCount"],
            "workerId": worker_id,
            "fencingToken": fencing_token,
            "status": "running",
            "startedAt": now,
            "heartbeatAt": now,
        }
    )
    await db.experiments.update_one(
        {"_id": job["experimentId"], "status": "queued"},
        {"$set": {"status": "running", "updatedAt": now}},
    )
    return job


async def heartbeat_job(
    db: DatabaseManager,
    job_id: str,
    attempt_id: str,
    fencing_token: int,
    lease_ttl_s: float = DEFAULT_LEASE_TTL_S,
) -> str | None:
    """Renew job lease and return current job status if still owned by this attempt."""
    now = utc_now()
    expires = now + timedelta(seconds=lease_ttl_s)
    doc = await db.jobs.find_one_and_update(
        {
            "_id": job_id,
            "currentAttemptId": attempt_id,
            "fencingToken": fencing_token,
            "status": {"$in": ["running", "cancellation_requested"]},
        },
        {"$set": {"leaseExpiresAt": expires, "heartbeatAt": now, "updatedAt": now}},
        return_document=ReturnDocument.AFTER,
    )
    if doc is None:
        return None
    await db.job_attempts.update_one(
        {"_id": attempt_id},
        {"$set": {"heartbeatAt": now}},
    )
    return doc["status"]


async def publish_job_success(
    db: DatabaseManager,
    job_id: str,
    attempt_id: str,
    fencing_token: int,
    experiment_id: str,
    project_id: str,
    result_payload: dict,
) -> bool:
    """Conditionally publish result only if this attempt + fencing token is still authoritative."""
    now = utc_now()
    job = await db.jobs.find_one_and_update(
        {
            "_id": job_id,
            "currentAttemptId": attempt_id,
            "fencingToken": fencing_token,
            "status": {"$in": ["running", "cancellation_requested"]},
        },
        {
            "$set": {
                "status": "succeeded",
                "leaseExpiresAt": None,
                "error": None,
                "updatedAt": now,
            }
        },
        return_document=ReturnDocument.AFTER,
    )
    if job is None:
        return False

    result_id = str(uuid4())
    result_doc = {
        "_id": result_id,
        "experimentId": experiment_id,
        "projectId": project_id,
        **({"ownerId": job["ownerId"]} if job.get("ownerId") else {}),
        "jobId": job_id,
        "attemptId": attempt_id,
        "fencingToken": fencing_token,
        "metrics": result_payload,
        "createdAt": now,
    }
    try:
        await db.simulation_results.insert_one(result_doc)
    except DuplicateKeyError:
        existing = await db.simulation_results.find_one({"experimentId": experiment_id})
        if existing:
            result_id = existing["_id"]

    await db.job_attempts.update_one(
        {"_id": attempt_id},
        {"$set": {"status": "succeeded", "finishedAt": now}},
    )
    await db.experiments.update_one(
        {"_id": experiment_id},
        {
            "$set": {
                "status": "succeeded",
                "resultId": result_id,
                "error": None,
                "updatedAt": now,
            }
        },
    )
    return True


async def publish_job_terminal_state(
    db: DatabaseManager,
    job_id: str,
    attempt_id: str,
    fencing_token: int,
    experiment_id: str,
    status: str,
    error: dict | None = None,
) -> bool:
    now = utc_now()
    job = await db.jobs.find_one_and_update(
        {
            "_id": job_id,
            "currentAttemptId": attempt_id,
            "fencingToken": fencing_token,
            "status": {"$in": ["running", "cancellation_requested"]},
        },
        {
            "$set": {
                "status": status,
                "leaseExpiresAt": None,
                "error": error,
                "updatedAt": now,
            }
        },
        return_document=ReturnDocument.AFTER,
    )
    if job is None:
        return False

    await db.job_attempts.update_one(
        {"_id": attempt_id},
        {"$set": {"status": status, "error": error, "finishedAt": now}},
    )
    await db.experiments.update_one(
        {"_id": experiment_id},
        {"$set": {"status": status, "error": error, "updatedAt": now}},
    )
    return True
