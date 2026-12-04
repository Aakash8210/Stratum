from contextlib import asynccontextmanager
from urllib.parse import urlparse

from fastapi import FastAPI, Request

from stratum.auth_routes import auth_router, webhook_router
from stratum.config import Settings
from stratum.db import DatabaseManager
from stratum.draft_routes import draft_router
from stratum.errors import error_response, register_exception_handlers
from stratum.experiment_routes import experiments_router, jobs_router
from stratum.ml_routes import ml_router
from stratum.optimization_routes import optimization_router
from stratum.pricing_routes import pricing_router
from stratum.report_routes import report_router
from stratum.routes import health_router, projects_router
from stratum.version_routes import versions_router


def create_app(settings: Settings | None = None) -> FastAPI:
    resolved_settings = settings or Settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        db = DatabaseManager(resolved_settings)
        app.state.db = db
        await db.startup()
        try:
            yield
        finally:
            await db.close()

    app = FastAPI(title="STRATUM API", version="0.1.0", lifespan=lifespan)
    app.state.settings = resolved_settings
    register_exception_handlers(app)

    @app.middleware("http")
    async def enforce_allowed_hosts(request: Request, call_next):
        host_header = request.headers.get("host", "")
        hostname = (urlparse(f"//{host_header}").hostname or "").lower()
        if hostname not in resolved_settings.allowed_hosts:
            return error_response(400, "invalid_host", "Host header is not allowed.")
        origin_header = request.headers.get("origin")
        if origin_header:
            origin_host = (urlparse(origin_header).hostname or "").lower()
            if origin_host not in resolved_settings.allowed_hosts:
                return error_response(403, "invalid_origin", "Origin header is not allowed.")
        response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault("Referrer-Policy", "no-referrer")
        response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
        response.headers.setdefault("Cross-Origin-Opener-Policy", "same-origin")
        response.headers.setdefault(
            "Content-Security-Policy",
            "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
        )
        if request.url.path.startswith("/api/"):
            response.headers.setdefault("Cache-Control", "no-store")
        return response

    app.include_router(health_router)
    app.include_router(auth_router)
    app.include_router(webhook_router)
    app.include_router(projects_router)
    app.include_router(versions_router)
    app.include_router(experiments_router)
    app.include_router(jobs_router)
    app.include_router(pricing_router)
    app.include_router(ml_router)
    app.include_router(optimization_router)
    app.include_router(report_router)
    app.include_router(draft_router)
    return app


app = create_app()
