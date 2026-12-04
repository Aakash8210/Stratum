"""Persistent ML artifact storage backed by MongoDB GridFS with SHA-256 verification."""

from __future__ import annotations

import tempfile
from pathlib import Path
from typing import Literal

from bson import ObjectId
from gridfs.asynchronous import AsyncGridFSBucket

from stratum.config import Settings, is_remote_mongodb_uri
from stratum.db import DatabaseManager
from stratum.errors import AppError
from stratum.ml.pipeline import sha256_file

GRIDFS_BUCKET_NAME = "ml_artifacts"


def resolve_storage_backend(settings: Settings) -> Literal["local", "gridfs"]:
    if settings.artifact_storage_backend == "gridfs":
        return "gridfs"
    if settings.artifact_storage_backend == "local":
        return "local"
    return "gridfs" if is_remote_mongodb_uri(settings.mongodb_uri) else "local"


def get_gridfs_bucket(db: DatabaseManager) -> AsyncGridFSBucket:
    return AsyncGridFSBucket(db.db, bucket_name=GRIDFS_BUCKET_NAME)


async def check_user_artifact_storage_quota(
    db: DatabaseManager, owner_id: str, new_bytes: int
) -> None:
    used = 0
    for col in (db.ml_datasets, db.ml_models):
        async for doc in col.find({"ownerId": owner_id}, {"sizeBytes": 1}):
            used += int(doc.get("sizeBytes") or 0)
    limit = db.settings.max_artifact_storage_bytes_per_user
    if limit > 0 and used + new_bytes > limit:
        raise AppError(
            429,
            "artifact_storage_quota_exceeded",
            "Per-user ML artifact storage quota exceeded.",
        )


async def upload_artifact_to_gridfs(
    db: DatabaseManager,
    *,
    owner_id: str,
    artifact_id: str,
    kind: str,
    filename: str,
    local_path: Path,
    expected_sha256: str,
) -> tuple[str, int]:
    actual_sha = sha256_file(local_path)
    if actual_sha != expected_sha256:
        raise AppError(500, "artifact_integrity_error", "Artifact checksum mismatch before upload.")
    data = local_path.read_bytes()
    bucket = get_gridfs_bucket(db)
    file_id = await bucket.upload_from_stream(
        filename,
        data,
        metadata={
            "ownerId": owner_id,
            "artifactId": artifact_id,
            "kind": kind,
            "sha256": expected_sha256,
        },
    )
    return str(file_id), len(data)


async def delete_gridfs_artifact(db: DatabaseManager, gridfs_file_id: str) -> None:
    try:
        oid = ObjectId(gridfs_file_id)
    except Exception:
        return
    bucket = get_gridfs_bucket(db)
    try:
        await bucket.delete(oid)
    except Exception:
        pass


async def materialize_gridfs_artifact(
    db: DatabaseManager,
    doc: dict,
    *,
    owner_id: str,
    suffix: str,
) -> Path:
    if doc.get("ownerId") != owner_id:
        raise AppError(403, "forbidden", "Artifact belongs to another user.")
    raw_id = doc.get("gridfsFileId")
    if not raw_id:
        raise AppError(404, "artifact_unavailable", "GridFS artifact reference is missing.")
    try:
        oid = ObjectId(str(raw_id))
    except Exception as exc:
        raise AppError(404, "artifact_unavailable", "Invalid GridFS artifact identifier.") from exc

    bucket = get_gridfs_bucket(db)
    try:
        stream = await bucket.open_download_stream(oid)
    except Exception as exc:
        raise AppError(404, "artifact_unavailable", "ML artifact not found in GridFS.") from exc

    meta = stream.metadata or {}
    if meta.get("ownerId") and meta.get("ownerId") != owner_id:
        await stream.close()
        raise AppError(403, "forbidden", "GridFS artifact ownership mismatch.")

    tmp = tempfile.NamedTemporaryFile(delete=False, suffix=suffix)
    tmp_path = Path(tmp.name)
    try:
        data = await stream.read()
        tmp.write(data)
        tmp.close()
    except Exception:
        tmp.close()
        tmp_path.unlink(missing_ok=True)
        raise
    finally:
        await stream.close()

    expected_sha = doc.get("sha256")
    if expected_sha and sha256_file(tmp_path) != expected_sha:
        tmp_path.unlink(missing_ok=True)
        raise AppError(500, "artifact_integrity_error", "GridFS artifact checksum verification failed.")
    return tmp_path
