import json

from fastapi import APIRouter, Depends, Request

from stratum.auth import AuthenticatedUser, get_current_user
from stratum.db import DatabaseManager
from stratum.errors import AppError
from stratum.users import apply_clerk_webhook_event, verify_clerk_webhook_signature

auth_router = APIRouter(prefix="/api/v1/auth", tags=["auth"])
webhook_router = APIRouter(prefix="/api/v1/webhooks", tags=["webhooks"])


@auth_router.get("/config")
async def get_auth_config(request: Request) -> dict:
    settings = getattr(request.app.state, "settings", None) or request.app.state.db.settings
    return {
        "authMode": settings.auth_mode,
        "clerkPublishableKey": settings.clerk_publishable_key if settings.auth_mode == "clerk" else "",
    }


@auth_router.get("/me")
async def get_me(
    request: Request, user: AuthenticatedUser = Depends(get_current_user)
) -> dict:
    db: DatabaseManager = request.app.state.db
    await db.ensure_initialized()
    settings = db.settings

    projects_count = await db.projects.count_documents({"ownerId": user.user_id})
    active_jobs_count = await db.jobs.count_documents(
        {
            "ownerId": user.user_id,
            "status": {"$in": ["queued", "running", "cancellation_requested"]},
        }
    )
    datasets_count = await db.ml_datasets.count_documents({"ownerId": user.user_id})
    models_count = await db.ml_models.count_documents({"ownerId": user.user_id})
    reports_count = await db.reports.count_documents({"ownerId": user.user_id})

    user_doc = await db.users.find_one({"clerkUserId": user.user_id})
    return {
        "internalUserId": user_doc["_id"] if user_doc else user.internal_user_id,
        "userId": user.user_id,
        "name": user_doc.get("name") if user_doc else user.name,
        "email": user_doc.get("email") if user_doc else user.email,
        "profileImageUrl": user_doc.get("profileImageUrl") if user_doc else user.profile_image_url,
        "status": user_doc.get("status", "active") if user_doc else user.status,
        "sessionStatus": user_doc.get("sessionStatus", "signed_out") if user_doc else "signed_out",
        "createdAt": user_doc.get("createdAt") if user_doc else None,
        "lastLoginAt": user_doc.get("lastLoginAt") if user_doc else None,
        "lastLogoutAt": user_doc.get("lastLogoutAt") if user_doc else None,
        "loginCount": user_doc.get("loginCount", 0) if user_doc else 0,
        "activeSessionCount": user_doc.get("activeSessionCount", 0) if user_doc else 0,
        "authMode": user.auth_mode,
        "quotas": {
            "projects": {"used": projects_count, "limit": settings.max_projects_per_user},
            "activeJobs": {"used": active_jobs_count, "limit": settings.max_active_jobs_per_user},
            "mlDatasets": {"used": datasets_count, "limit": settings.max_datasets_per_user},
            "mlModels": {"used": models_count, "limit": settings.max_models_per_user},
            "reports": {"used": reports_count, "limit": settings.max_reports_per_user},
        },
    }


@webhook_router.post("/clerk")
async def clerk_webhook(request: Request) -> dict:
    db: DatabaseManager = request.app.state.db
    await db.ensure_initialized()
    body = await request.body()
    verify_clerk_webhook_signature(
        body,
        svix_id=request.headers.get("svix-id"),
        svix_timestamp=request.headers.get("svix-timestamp"),
        svix_signature=request.headers.get("svix-signature"),
        webhook_secret=db.settings.clerk_webhook_secret,
    )
    try:
        payload = json.loads(body.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise AppError(400, "invalid_webhook_payload", "Webhook body must be valid JSON.") from exc

    event_type = payload.get("type")
    data = payload.get("data")
    if not isinstance(event_type, str) or not isinstance(data, dict):
        raise AppError(400, "invalid_webhook_payload", "Webhook payload missing type or data.")

    doc = await apply_clerk_webhook_event(db, event_type, data)
    return {
        "received": True,
        "eventType": event_type,
        "syncedUserId": doc["_id"] if doc else None,
    }
