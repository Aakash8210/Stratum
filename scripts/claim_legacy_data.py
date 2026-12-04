#!/usr/bin/env python3
"""Safely assign ownership to legacy MongoDB documents missing `ownerId`.

Never overwrites documents that already have an `ownerId`.
"""

import argparse
import asyncio
import sys
from pathlib import Path

BACKEND_SRC = Path(__file__).resolve().parent.parent / "backend" / "src"
sys.path.insert(0, str(BACKEND_SRC))

from stratum.config import Settings  # noqa: E402
from stratum.db import DatabaseManager  # noqa: E402

OWNED_COLLECTIONS = (
    "projects",
    "architecture_versions",
    "scenario_versions",
    "experiments",
    "simulation_results",
    "jobs",
    "ml_datasets",
    "ml_models",
    "ml_predictions",
    "optimization_studies",
    "comparisons",
    "reports",
)


async def claim_legacy_documents(db: DatabaseManager, owner_id: str, dry_run: bool = False) -> dict[str, int]:
    counts: dict[str, int] = {}
    filt = {"ownerId": {"$exists": False}}
    for name in OWNED_COLLECTIONS:
        coll = db.db[name]
        if dry_run:
            counts[name] = await coll.count_documents(filt)
        else:
            res = await coll.update_many(filt, {"$set": {"ownerId": owner_id}})
            counts[name] = res.modified_count
    return counts


async def main() -> None:
    parser = argparse.ArgumentParser(description="Assign ownerId to unowned legacy STRATUM records.")
    parser.add_argument("--owner-id", required=True, help="Target owner user_id (e.g. local-dev or user_2abc...)")
    parser.add_argument("--dry-run", action="store_true", help="Count unowned documents without modifying them.")
    args = parser.parse_args()

    db = DatabaseManager(Settings())
    await db.ensure_initialized()
    counts = await claim_legacy_documents(db, args.owner_id, dry_run=args.dry_run)
    await db.close()
    action = "Would update" if args.dry_run else "Updated"
    for name, n in counts.items():
        if n > 0:
            print(f"{action} {name}: {n}")
    print(f"Total {sum(counts.values())} legacy documents {'found' if args.dry_run else f'assigned to {args.owner_id}'}.")


if __name__ == "__main__":
    asyncio.run(main())
