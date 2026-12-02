import os
from uuid import uuid4

import pytest
from pymongo import AsyncMongoClient
from pymongo.errors import WriteError
from test_api import PROJECTS, app_for, assert_error, assert_project, http_client, settings_for

pytestmark = pytest.mark.integration


@pytest.fixture
async def mongo():
    uri = os.getenv("INFRASIM_TEST_MONGODB_URI")
    if not uri:
        pytest.skip("Set INFRASIM_TEST_MONGODB_URI to a test MongoDB server.")
    database = f"infrasim_test_{uuid4().hex}"
    async with AsyncMongoClient(uri, serverSelectionTimeoutMS=2_000) as client:
        await client.admin.command("ping")
        try:
            yield settings_for(uri, database), client[database]["projects"]
        finally:
            await client.drop_database(database)


async def test_project_crud_survives_app_restart(mongo):
    settings, _ = mongo
    app = app_for(settings)
    async with app.router.lifespan_context(app), http_client(app) as client:
        ready = await client.get("/health/ready")
        assert ready.status_code == 200
        assert ready.json() == {"status": "ready", "database": "connected"}

        response = await client.post(
            PROJECTS,
            json={"name": "  Initial deployment  ", "description": "Keep this description."},
        )
        assert response.status_code == 201, response.text
        created = response.json()
        assert_project(created, name="Initial deployment", description="Keep this description.")
        assert created["createdAt"] == created["updatedAt"]

        url = f"{PROJECTS}/{created['id']}"
        assert (await client.get(url)).json() == created

        response = await client.patch(url, json={"name": "  Renamed deployment  "})
        assert response.status_code == 200
        renamed = response.json()
        assert_project(renamed, name="Renamed deployment", description="Keep this description.")
        assert renamed["id"] == created["id"]
        assert renamed["createdAt"] == created["createdAt"]
        assert renamed["updatedAt"] >= created["updatedAt"]

    restarted = app_for(settings)
    async with restarted.router.lifespan_context(restarted), http_client(restarted) as client:
        assert (await client.get(url)).json() == renamed
        listing = await client.get(PROJECTS)
        assert listing.json() == {"items": [renamed], "total": 1, "limit": 50, "offset": 0}
        response = await client.delete(url)
        assert response.status_code == 204
        assert response.content == b""
        assert_error(await client.get(url), 404, "project_not_found")
        assert_error(await client.patch(url, json={"name": "New"}), 404, "project_not_found")
        assert_error(await client.delete(url), 404, "project_not_found")


async def test_projects_page_has_stable_order_and_reports_total(mongo):
    settings, _ = mongo
    app = app_for(settings)
    async with app.router.lifespan_context(app), http_client(app) as client:
        created = []
        for name in ("Alpha", "Beta", "Gamma"):
            response = await client.post(PROJECTS, json={"name": name})
            assert response.status_code == 201, response.text
            assert_project(response.json(), name=name, description="")
            created.append(response.json())

        expected = sorted(created, key=lambda p: (p["createdAt"], p["id"]), reverse=True)
        first = await client.get(PROJECTS, params={"limit": 2})
        assert first.json() == {"items": expected[:2], "total": 3, "limit": 2, "offset": 0}
        next_page = await client.get(PROJECTS, params={"limit": 2, "offset": 2})
        assert next_page.json() == {"items": expected[2:], "total": 3, "limit": 2, "offset": 2}
        beyond = await client.get(PROJECTS, params={"limit": 2, "offset": 3})
        assert beyond.json() == {"items": [], "total": 3, "limit": 2, "offset": 3}


async def test_mongodb_itself_enforces_project_schema_and_sort_index(mongo):
    settings, collection = mongo
    app = app_for(settings)
    async with app.router.lifespan_context(app), http_client(app) as client:
        assert (await client.get("/health/ready")).status_code == 200

    with pytest.raises(WriteError) as exc_info:
        await collection.insert_one({"name": 3})
    assert exc_info.value.code == 121

    indexes = await collection.index_information()
    assert any(index["key"] == [("createdAt", -1), ("_id", -1)] for index in indexes.values())
