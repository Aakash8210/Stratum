import ipaddress
from contextlib import asynccontextmanager
from urllib.parse import urlparse

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware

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
from stratum.worker import EmbeddedWorkerSupervisor


def create_app(settings: Settings | None = None) -> FastAPI:
    resolved_settings = settings or Settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        db = DatabaseManager(resolved_settings)
        app.state.db = db
        await db.startup()
        supervisor: EmbeddedWorkerSupervisor | None = None
        if resolved_settings.embedded_worker_enabled:
            supervisor = EmbeddedWorkerSupervisor(
                base_delay_s=resolved_settings.worker_restart_base_delay_s,
                max_delay_s=resolved_settings.worker_restart_max_delay_s,
                max_restarts=resolved_settings.worker_max_restarts,
            )
            app.state.worker_supervisor = supervisor
            await supervisor.start()
        try:
            yield
        finally:
            if supervisor is not None:
                await supervisor.stop()
            await db.close()

    app = FastAPI(title="STRATUM API", version="0.1.0", lifespan=lifespan)
    app.state.settings = resolved_settings
    register_exception_handlers(app)

    cors_origin_hosts = {
        (urlparse(o).hostname or "").lower()
        for o in resolved_settings.cors_origins
        if urlparse(o).hostname
    }
    allowed_origin_hosts = {h.lower() for h in resolved_settings.allowed_hosts} | cors_origin_hosts

    if resolved_settings.cors_origins:
        app.add_middleware(
            CORSMiddleware,
            allow_origins=list(resolved_settings.cors_origins),
            allow_credentials=False,
            allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
            allow_headers=["Authorization", "Content-Type"],
        )

    def _is_ip_literal(host: str) -> bool:
        try:
            ipaddress.ip_address(host.strip("[]"))
            return True
        except ValueError:
            return False

    @app.middleware("http")
    async def enforce_allowed_hosts(request: Request, call_next):
        is_health_probe = request.method in ("GET", "HEAD") and request.url.path in (
            "/health/live",
            "/health/ready",
        )
        host_header = request.headers.get("host", "")
        hostname = (urlparse(f"//{host_header}").hostname or "").lower()
        host_ok = hostname in resolved_settings.allowed_hosts or (
            is_health_probe and _is_ip_literal(hostname)
        )
        if not host_ok:
            return error_response(400, "invalid_host", "Host header is not allowed.")
        origin_header = request.headers.get("origin")
        if origin_header:
            origin_host = (urlparse(origin_header).hostname or "").lower()
            if origin_host not in allowed_origin_hosts:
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
