#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
export MONGODB_URI="${MONGODB_URI:-mongodb://127.0.0.1:27018}"
export MONGODB_DATABASE="${MONGODB_DATABASE:-infrasim}"
exec backend/.venv/bin/python -m infrasim.worker
