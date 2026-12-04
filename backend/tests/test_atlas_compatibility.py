import os
import sys
from pathlib import Path
from uuid import uuid4

import certifi
import pytest

from stratum.config import Settings, is_remote_mongodb_uri
from stratum.db import DatabaseManager, build_mongo_client_kwargs

_SCRIPTS_DIR = str(Path(__file__).resolve().parents[2] / "scripts")
if _SCRIPTS_DIR not in sys.path:
    sys.path.insert(0, _SCRIPTS_DIR)


def test_atlas_uri_detection_timeout_and_tls_kwargs() -> None:
    assert is_remote_mongodb_uri("mongodb://127.0.0.1:27018") is False
    assert is_remote_mongodb_uri("mongodb://localhost:27018") is False
    assert is_remote_mongodb_uri("mongodb+srv://user:pass@cluster0.abcde.mongodb.net/stratum") is True
    assert is_remote_mongodb_uri("mongodb://remote-host.example.com:27017") is True

    local_settings = Settings(_env_file=None, mongodb_uri="mongodb://127.0.0.1:27018")
    assert local_settings.mongodb_timeout_ms == 2000
    local_kwargs = build_mongo_client_kwargs(local_settings)
    assert "tlsCAFile" not in local_kwargs
    assert local_kwargs["maxPoolSize"] == 20

    atlas_settings = Settings(_env_file=None, mongodb_uri="mongodb+srv://user:pass@cluster0.abcde.mongodb.net/stratum")
    assert atlas_settings.mongodb_timeout_ms == 10000
    atlas_kwargs = build_mongo_client_kwargs(atlas_settings)
    assert atlas_kwargs["tlsCAFile"] == certifi.where()
    assert atlas_kwargs["retryWrites"] is True
    assert atlas_kwargs["socketTimeoutMS"] >= 15000


@pytest.mark.asyncio
async def test_migration_script_dry_run_and_idempotent_execute(tmp_path: Path) -> None:
    mongo_uri = os.environ.get("STRATUM_TEST_MONGODB_URI")
    if not mongo_uri:
        pytest.skip("Set STRATUM_TEST_MONGODB_URI to a test MongoDB server.")

    from migrate_local_to_atlas import migrate_database

    src_name = f"stratum_mig_src_{uuid4().hex[:8]}"
    dst_name = f"stratum_mig_dst_{uuid4().hex[:8]}"
    src_db = DatabaseManager(Settings(mongodb_uri=mongo_uri, mongodb_database=src_name))
    dst_db = DatabaseManager(Settings(mongodb_uri=mongo_uri, mongodb_database=dst_name))
    try:
        doc_id = str(uuid4())
        await src_db.projects.insert_one(
            {
                "_id": doc_id,
                "ownerId": "user_1",
                "name": "Atlas Migration Test",
                "description": "",
                "createdAt": "2026-12-04T00:00:00Z",
                "updatedAt": "2026-12-04T00:00:00Z",
            }
        )
        dry = migrate_database(
            source_uri=mongo_uri,
            source_db_name=src_name,
            target_uri=mongo_uri,
            target_db_name=dst_name,
            execute=False,
        )
        assert dry["projects"]["would_insert"] == 1
        assert dry["projects"]["target_after"] == 0

        exe = migrate_database(
            source_uri=mongo_uri,
            source_db_name=src_name,
            target_uri=mongo_uri,
            target_db_name=dst_name,
            execute=True,
            backup_dir=tmp_path / "backup",
        )
        assert exe["projects"]["inserted"] == 1
        assert exe["projects"]["target_after"] == 1
        assert (tmp_path / "backup" / "projects.bson").exists()

        # Re-running is idempotent and preserves source.
        rerun = migrate_database(
            source_uri=mongo_uri,
            source_db_name=src_name,
            target_uri=mongo_uri,
            target_db_name=dst_name,
            execute=True,
        )
        assert rerun["projects"]["inserted"] == 0
        assert await src_db.projects.count_documents({}) == 1
    finally:
        await src_db.client.drop_database(src_name)
        await dst_db.client.drop_database(dst_name)
        await src_db.close()
        await dst_db.close()
