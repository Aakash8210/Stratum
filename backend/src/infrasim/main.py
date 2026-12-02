from contextlib import asynccontextmanager
from urllib.parse import urlparse

from fastapi import FastAPI, Request

from infrasim.config import Settings
from infrasim.db import DatabaseManager
from infrasim.errors import error_response, register_exception_handlers
from infrasim.experiment_routes import experiments_router, jobs_router
from infrasim.routes import health_router, projects_router
from infrasim.version_routes import versions_router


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

    app = FastAPI(title="InfraSim API", version="0.1.0", lifespan=lifespan)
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
        return await call_next(request)

    app.include_router(health_router)
    app.include_router(projects_router)
    app.include_router(versions_router)
    app.include_router(experiments_router)
    app.include_router(jobs_router)
    return app


app = create_app()
