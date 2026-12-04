from datetime import UTC, datetime
from uuid import UUID

import pytest
from httpx import ASGITransport, AsyncClient

PROJECTS = "/api/v1/projects"


def settings_for(uri: str, database: str):
    from stratum.config import Settings

    return Settings(
        mongodb_uri=uri,
        mongodb_database=database,
        mongodb_timeout_ms=250,
        auth_mode="local_dev",
    )


def app_for(settings):
    from stratum.main import create_app

    return create_app(settings)


def http_client(app):
    return AsyncClient(transport=ASGITransport(app=app), base_url="http://127.0.0.1:8000")


def assert_error(response, status: int, code: str):
    assert response.status_code == status, response.text
    body = response.json()
    assert set(body) == {"error"}
    assert body["error"]["code"] == code
    assert body["error"]["message"]
    return body["error"]


@pytest.fixture
async def offline_client(unused_tcp_port):
    settings = settings_for(f"mongodb://127.0.0.1:{unused_tcp_port}", "stratum_test")
    app = app_for(settings)
    async with app.router.lifespan_context(app), http_client(app) as client:
        yield client


async def test_liveness_when_mongodb_is_unavailable(offline_client):
    response = await offline_client.get("/health/live")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


async def test_readiness_and_projects_when_mongodb_is_unavailable(offline_client):
    for path in ("/health/ready", PROJECTS):
        response = await offline_client.get(path)
        assert_error(response, 503, "database_unavailable")
        assert "127.0.0.1" not in response.text


@pytest.mark.parametrize(
    "payload",
    [
        {},
        {"name": " \t\n "},
        {"name": "n" * 121},
        {"name": {"$ne": ""}},
        {"name": "Project", "description": None},
        {"name": "Project", "description": "d" * 2_001},
        {"name": "Project", "$set": {"name": "unexpected"}},
    ],
)
async def test_create_rejects_invalid_input_before_querying_mongodb(offline_client, payload):
    error = assert_error(await offline_client.post(PROJECTS, json=payload), 422, "validation_error")
    assert error["details"]
    assert "input" not in error["details"][0]


@pytest.mark.parametrize("method", ["GET", "PATCH", "DELETE"])
async def test_invalid_project_id(offline_client, method):
    response = await offline_client.request(method, f"{PROJECTS}/invalid", json={"name": "Valid"})
    assert_error(response, 422, "validation_error")


async def test_rename_accepts_only_name(offline_client):
    response = await offline_client.patch(
        f"{PROJECTS}/991e15ed-e74a-4ae4-ba76-a116cd81b11f",
        json={"name": "New name", "description": "Extra"},
    )
    assert_error(response, 422, "validation_error")


@pytest.mark.parametrize("query", ["limit=0", "limit=101", "offset=-1", "offset=100001"])
async def test_list_bounds_pagination(offline_client, query):
    response = await offline_client.get(f"{PROJECTS}?{query}")
    assert_error(response, 422, "validation_error")


async def test_local_api_rejects_foreign_host_and_origin(offline_client):
    response = await offline_client.get("/health/live", headers={"Host": "example.org:8000"})
    assert_error(response, 400, "invalid_host")
    response = await offline_client.post(
        PROJECTS, headers={"Origin": "https://example.org"}, json={"name": "Project"}
    )
    assert_error(response, 403, "invalid_origin")
    response = await offline_client.get(
        "/health/live", headers={"Host": "[::1]:8000", "Origin": "http://localhost:5173"}
    )
    assert response.status_code == 200


async def test_routing_errors_keep_the_error_envelope(offline_client):
    assert_error(await offline_client.get("/missing"), 404, "not_found")
    response = await offline_client.put(PROJECTS)
    assert_error(response, 405, "method_not_allowed")
    assert response.headers["allow"]


def assert_project(project, *, name: str, description: str):
    assert set(project) == {"id", "name", "description", "createdAt", "updatedAt"}
    assert str(UUID(project["id"])) == project["id"]
    assert project["name"] == name
    assert project["description"] == description
    for field in ("createdAt", "updatedAt"):
        assert datetime.fromisoformat(project[field]).tzinfo == UTC
