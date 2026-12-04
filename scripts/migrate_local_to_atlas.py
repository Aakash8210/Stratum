"""Non-destructive migration from local self-hosted MongoDB to MongoDB Atlas (or target MongoDB).

Dry-run by default. Pass --execute to write to the target database. Never prints URIs or credentials,
and never deletes the source database.
"""

from __future__ import annotations

import argparse
import os
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import certifi
from bson import encode
from pymongo import MongoClient


def _client_kwargs(uri: str) -> dict[str, Any]:
    lower = uri.lower()
    kwargs: dict[str, Any] = {
        "serverSelectionTimeoutMS": 10000,
        "connectTimeoutMS": 10000,
        "retryWrites": True,
        "appname": "stratum-migration",
    }
    if lower.startswith("mongodb+srv://") or "tls=true" in lower or "ssl=true" in lower:
        kwargs["tlsCAFile"] = certifi.where()
    return kwargs


def migrate_database(
    *,
    source_uri: str,
    source_db_name: str,
    target_uri: str,
    target_db_name: str,
    execute: bool = False,
    backup_dir: Path | None = None,
) -> dict[str, dict[str, int]]:
    src_client = MongoClient(source_uri, **_client_kwargs(source_uri))
    dst_client = MongoClient(target_uri, **_client_kwargs(target_uri))
    try:
        src_db = src_client[source_db_name]
        dst_db = dst_client[target_db_name]
        src_client.admin.command("ping")
        dst_client.admin.command("ping")

        collections = sorted(c for c in src_db.list_collection_names() if not c.startswith("system."))
        summary: dict[str, dict[str, int]] = {}

        if execute and backup_dir is not None:
            backup_dir.mkdir(parents=True, exist_ok=True)

        for col in collections:
            docs = list(src_db[col].find({}))
            if execute and backup_dir is not None:
                with open(backup_dir / f"{col}.bson", "wb") as fh:
                    for doc in docs:
                        fh.write(encode(doc))

            existing_ids = {d["_id"] for d in dst_db[col].find({}, {"_id": 1})}
            to_insert = [d for d in docs if d.get("_id") not in existing_ids]

            inserted = 0
            if execute and to_insert:
                res = dst_db[col].insert_many(to_insert, ordered=False)
                inserted = len(res.inserted_ids)

            summary[col] = {
                "source_count": len(docs),
                "target_before": len(existing_ids),
                "would_insert" if not execute else "inserted": len(to_insert) if not execute else inserted,
                "target_after": dst_db[col].count_documents({}),
            }
        return summary
    finally:
        src_client.close()
        dst_client.close()


def main() -> None:
    parser = argparse.ArgumentParser(description="Safely migrate local STRATUM MongoDB data to Atlas.")
    parser.add_argument("--source-uri", default="mongodb://127.0.0.1:27018")
    parser.add_argument("--source-db", default="stratum")
    parser.add_argument("--target-uri", default=os.environ.get("ATLAS_MONGODB_URI", ""))
    parser.add_argument("--target-db", default="stratum")
    parser.add_argument(
        "--backup-dir",
        default=f".runtime/backups/pre_atlas_{datetime.now(UTC).strftime('%Y%m%dT%H%M%SZ')}",
    )
    parser.add_argument("--execute", action="store_true", help="Actually write missing documents to target.")
    args = parser.parse_args()

    if not args.target_uri:
        raise SystemExit("Provide --target-uri or set ATLAS_MONGODB_URI.")

    mode = "EXECUTE" if args.execute else "DRY-RUN"
    print(f"STRATUM MongoDB Migration ({mode}) -> target DB '{args.target_db}'")
    summary = migrate_database(
        source_uri=args.source_uri,
        source_db_name=args.source_db,
        target_uri=args.target_uri,
        target_db_name=args.target_db,
        execute=args.execute,
        backup_dir=Path(args.backup_dir) if args.execute else None,
    )
    for col, stats in summary.items():
        print(f"  {col}: {stats}")


if __name__ == "__main__":
    main()
