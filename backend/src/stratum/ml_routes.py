import asyncio
from pathlib import Path
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, Request, status
from pydantic import BaseModel, ConfigDict, Field
from pymongo import DESCENDING

from stratum.auth import (
    AuthenticatedUser,
    atomic_quota_reservation,
    get_current_user,
    safe_user_artifact_root,
    user_quota_lock,
)
from stratum.db import DatabaseManager
from stratum.errors import AppError
from stratum.ml.domain import check_prediction_eligibility
from stratum.ml.pipeline import (
    generate_ml_dataset,
    load_verified_model_bundle,
    predict_from_bundle,
    train_and_evaluate_models,
)
from stratum.ml.storage import (
    check_user_artifact_storage_quota,
    delete_gridfs_artifact,
    materialize_gridfs_artifact,
    resolve_storage_backend,
    upload_artifact_to_gridfs,
)
from stratum.models import utc_iso_now
from stratum.simulation import TopologySpec
from stratum.version_routes import _require_project

ml_router = APIRouter(prefix="/api/v1/ml", tags=["ml"])


class DatasetGenerateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    numConfigs: int = Field(default=30, ge=10, le=100)
    replicationsPerConfig: int = Field(default=2, ge=1, le=4)
    seed: int = Field(default=2026, ge=0)


class ModelTrainRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    datasetId: UUID
    seed: int = Field(default=2026, ge=0)


class PredictRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    projectId: UUID
    architectureVersionId: UUID
    modelId: UUID | None = None


def _artifact_root(db: DatabaseManager) -> Path:
    return Path(db.settings.artifact_dir).resolve()


def _safe_artifact_path(root: Path, raw_path: str) -> Path:
    resolved = Path(raw_path).resolve()
    if not resolved.is_relative_to(root):
        raise AppError(400, "invalid_artifact_path", "Artifact path is outside configured root.")
    return resolved


def _public_ml_doc(doc: dict) -> dict:
    return {
        "id": doc["_id"],
        **{k: v for k, v in doc.items() if k not in ("_id", "artifactPath", "gridfsFileId")},
    }


@ml_router.post("/datasets/generate", status_code=status.HTTP_201_CREATED)
async def create_dataset(
    payload: DatasetGenerateRequest,
    request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
) -> dict:
    db: DatabaseManager = request.app.state.db
    await db.ensure_initialized()
    if 0 < db.settings.memory_limit_mb <= 512 and payload.numConfigs * payload.replicationsPerConfig > 200:
        raise AppError(
            422,
            "workload_too_large",
            "Dataset generation exceeds 512 MB deployment memory budget; reduce numConfigs or replicationsPerConfig.",
        )
    async with user_quota_lock(request, user.user_id):
        async with atomic_quota_reservation(
            db,
            owner_id=user.user_id,
            resource="ml_datasets",
            target_collection=db.ml_datasets,
            quota_filter={"ownerId": user.user_id},
            limit=db.settings.max_datasets_per_user,
            message="Maximum ML datasets per user reached.",
        ):
            user_root = safe_user_artifact_root(_artifact_root(db), user.user_id)
            meta = await asyncio.to_thread(
                generate_ml_dataset,
                user_root,
                num_configs=payload.numConfigs,
                replications_per_config=payload.replicationsPerConfig,
                seed=payload.seed,
            )
            local_csv = Path(meta["artifactPath"])
            size_bytes = local_csv.stat().st_size if local_csv.exists() else 0
            await check_user_artifact_storage_quota(db, user.user_id, size_bytes)

            storage_fields: dict = {"storageBackend": "local", "sizeBytes": size_bytes}
            uploaded_fid: str | None = None
            if resolve_storage_backend(db.settings) == "gridfs":
                uploaded_fid, size_bytes = await upload_artifact_to_gridfs(
                    db,
                    owner_id=user.user_id,
                    artifact_id=meta["id"],
                    kind="ml_dataset",
                    filename=f"dataset_{meta['id']}.csv",
                    local_path=local_csv,
                    expected_sha256=meta["sha256"],
                )
                storage_fields = {
                    "storageBackend": "gridfs",
                    "gridfsFileId": uploaded_fid,
                    "sizeBytes": size_bytes,
                }
                local_csv.unlink(missing_ok=True)

            doc = {
                "_id": meta["id"],
                "ownerId": user.user_id,
                **{
                    k: v
                    for k, v in meta.items()
                    if k not in ("id", "artifactPath") or storage_fields["storageBackend"] == "local"
                },
                **storage_fields,
                "createdAt": utc_iso_now(),
            }
            try:
                await db.ml_datasets.insert_one(doc)
            except Exception:
                if uploaded_fid is not None:
                    await delete_gridfs_artifact(db, uploaded_fid)
                raise
    return _public_ml_doc(doc)


@ml_router.get("/datasets")
async def list_datasets(
    request: Request, user: AuthenticatedUser = Depends(get_current_user)
) -> dict:
    db: DatabaseManager = request.app.state.db
    cursor = db.ml_datasets.find({"ownerId": user.user_id}).sort([("createdAt", DESCENDING)]).limit(25)
    return {"items": [_public_ml_doc(d) async for d in cursor]}


@ml_router.post("/train", status_code=status.HTTP_201_CREATED)
async def train_model(
    payload: ModelTrainRequest,
    request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
) -> dict:
    db: DatabaseManager = request.app.state.db
    await db.ensure_initialized()
    async with user_quota_lock(request, user.user_id):
        async with atomic_quota_reservation(
            db,
            owner_id=user.user_id,
            resource="ml_models",
            target_collection=db.ml_models,
            quota_filter={"ownerId": user.user_id},
            limit=db.settings.max_models_per_user,
            message="Maximum ML models per user reached.",
        ):
            ds = await db.ml_datasets.find_one({"_id": str(payload.datasetId), "ownerId": user.user_id})
            if ds is None:
                raise AppError(404, "dataset_not_found", "Dataset not found.")
            user_root = safe_user_artifact_root(_artifact_root(db), user.user_id)
            ds_is_temp = False
            if ds.get("storageBackend") == "gridfs":
                ds_path = await materialize_gridfs_artifact(db, ds, owner_id=user.user_id, suffix=".csv")
                ds_is_temp = True
            else:
                raw_path = ds.get("artifactPath")
                if not raw_path:
                    raise AppError(404, "artifact_unavailable", "Dataset artifact is unavailable on this host.")
                ds_path = _safe_artifact_path(user_root, raw_path)
                if not ds_path.exists():
                    raise AppError(404, "artifact_unavailable", "Dataset artifact file is missing on this host.")
            try:
                meta = await asyncio.to_thread(
                    train_and_evaluate_models,
                    ds_path,
                    user_root,
                    dataset_id=ds["_id"],
                    seed=payload.seed,
                )
            except ValueError as exc:
                raise AppError(422, "training_error", str(exc)) from exc
            finally:
                if ds_is_temp:
                    ds_path.unlink(missing_ok=True)

            local_model = Path(meta["artifactPath"])
            size_bytes = local_model.stat().st_size if local_model.exists() else 0
            await check_user_artifact_storage_quota(db, user.user_id, size_bytes)

            storage_fields: dict = {"storageBackend": "local", "sizeBytes": size_bytes}
            uploaded_fid: str | None = None
            if resolve_storage_backend(db.settings) == "gridfs":
                uploaded_fid, size_bytes = await upload_artifact_to_gridfs(
                    db,
                    owner_id=user.user_id,
                    artifact_id=meta["id"],
                    kind="ml_model",
                    filename=f"model_{meta['id']}.joblib",
                    local_path=local_model,
                    expected_sha256=meta["sha256"],
                )
                storage_fields = {
                    "storageBackend": "gridfs",
                    "gridfsFileId": uploaded_fid,
                    "sizeBytes": size_bytes,
                }
                local_model.unlink(missing_ok=True)

            doc = {
                "_id": meta["id"],
                "ownerId": user.user_id,
                **{
                    k: v
                    for k, v in meta.items()
                    if k not in ("id", "artifactPath") or storage_fields["storageBackend"] == "local"
                },
                **storage_fields,
                "createdAt": utc_iso_now(),
            }
            try:
                await db.ml_models.insert_one(doc)
            except Exception:
                if uploaded_fid is not None:
                    await delete_gridfs_artifact(db, uploaded_fid)
                raise
    return _public_ml_doc(doc)


@ml_router.get("/models")
async def list_models(
    request: Request, user: AuthenticatedUser = Depends(get_current_user)
) -> dict:
    db: DatabaseManager = request.app.state.db
    cursor = db.ml_models.find({"ownerId": user.user_id}).sort([("createdAt", DESCENDING)]).limit(25)
    return {"items": [_public_ml_doc(d) async for d in cursor]}


@ml_router.post("/predict")
async def predict_architecture(
    payload: PredictRequest,
    request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
) -> dict:
    db: DatabaseManager = request.app.state.db
    await db.ensure_initialized()
    await _require_project(db, payload.projectId, owner_id=user.user_id)
    arch = await db.architecture_versions.find_one(
        {"_id": str(payload.architectureVersionId), "projectId": str(payload.projectId)}
    )
    if arch is None:
        raise AppError(404, "architecture_version_not_found", "Architecture version not found.")

    if payload.modelId:
        model_doc = await db.ml_models.find_one({"_id": str(payload.modelId), "ownerId": user.user_id})
    else:
        model_doc = await db.ml_models.find_one({"ownerId": user.user_id}, sort=[("createdAt", DESCENDING)])

    if model_doc is None:
        raise AppError(404, "model_not_found", "No trained ML model available. Train a model first.")

    try:
        topo = TopologySpec(
            nodes=arch["nodes"],
            edges=arch["edges"],
            request_timeout_s=arch.get("requestTimeoutS"),
        )
    except Exception as exc:
        return {
            "eligible": False,
            "reasons": [f"Invalid topology for ML prediction: {exc}"],
            "predictions": None,
            "modelId": model_doc["_id"],
            "disclaimer": "ML predictions are bounded surrogate estimates, not real-world cloud measurements.",
        }

    elig = check_prediction_eligibility(topo)
    if not elig.eligible or elig.features is None:
        return {
            "eligible": False,
            "reasons": elig.reasons,
            "predictions": None,
            "modelId": model_doc["_id"],
            "disclaimer": "Abstained due to out-of-domain or unsupported topology. Run SimPy simulation instead.",
        }

    user_root = safe_user_artifact_root(_artifact_root(db), user.user_id)
    model_is_temp = False
    if model_doc.get("storageBackend") == "gridfs":
        model_path = await materialize_gridfs_artifact(
            db, model_doc, owner_id=user.user_id, suffix=".joblib"
        )
        model_is_temp = True
    else:
        raw_path = model_doc.get("artifactPath")
        if not raw_path:
            raise AppError(404, "artifact_unavailable", "Model artifact is unavailable on this host.")
        model_path = _safe_artifact_path(user_root, raw_path)
        if not model_path.exists():
            raise AppError(404, "artifact_unavailable", "Model artifact file is missing on this host.")
    try:
        bundle = await asyncio.to_thread(
            load_verified_model_bundle, model_path, model_doc["sha256"]
        )
    except ValueError as exc:
        raise AppError(500, "model_integrity_error", "Model artifact failed integrity verification.") from exc
    finally:
        if model_is_temp:
            model_path.unlink(missing_ok=True)
    raw_preds = await asyncio.to_thread(predict_from_bundle, bundle, elig.features)

    evaluations = model_doc.get("evaluations", {})
    gated_preds: dict[str, float | None] = {}
    failed_targets: list[str] = []
    for target, val in raw_preds.items():
        if evaluations.get(target, {}).get("passedAcceptance", True):
            gated_preds[target] = val
        else:
            gated_preds[target] = None
            failed_targets.append(target)

    pred_doc = {
        "_id": str(uuid4()),
        "projectId": str(payload.projectId),
        "ownerId": user.user_id,
        "architectureVersionId": str(payload.architectureVersionId),
        "modelId": model_doc["_id"],
        "features": elig.features,
        "predictions": gated_preds,
        "failedTargets": failed_targets,
        "createdAt": utc_iso_now(),
    }
    await db.ml_predictions.insert_one(pred_doc)

    return {
        "id": pred_doc["_id"],
        "eligible": True,
        "reasons": (
            [f"Targets disabled (failed acceptance R² >= 0.50): {', '.join(failed_targets)}"]
            if failed_targets
            else []
        ),
        "predictions": gated_preds,
        "modelId": model_doc["_id"],
        "selectedModels": model_doc["selectedModels"],
        "disclaimer": "ML-predicted surrogate estimates from SimPy training data (distinct from simulated observations).",
    }
