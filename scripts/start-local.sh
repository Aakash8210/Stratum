#!/usr/bin/env bash
# Run from any directory. Uses an already running loopback MongoDB instance.
set -euo pipefail
ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
if [[ ! -x backend/.venv/bin/python ]]; then
  echo 'Backend environment missing. Follow README dependency setup first.' >&2
  exit 1
fi
if [[ ! -d frontend/node_modules ]]; then
  echo 'Frontend dependencies missing. Run npm ci in frontend first.' >&2
  exit 1
fi
export MONGODB_URI="${MONGODB_URI:-mongodb://127.0.0.1:27018}"
export MONGODB_DATABASE="${MONGODB_DATABASE:-infrasim}"
export API_PROXY_TARGET="${API_PROXY_TARGET:-http://127.0.0.1:8000}"
backend/.venv/bin/python -m uvicorn infrasim.main:app --host 127.0.0.1 --port 8000 &
api_pid=$!
(cd frontend && npm run dev -- --host 127.0.0.1) &
web_pid=$!
cleanup() { kill "$api_pid" "$web_pid" 2>/dev/null || true; }
trap cleanup EXIT INT TERM
printf '%s\n' 'InfraSim: http://127.0.0.1:5173 | API: http://127.0.0.1:8000/docs'
wait "$api_pid" "$web_pid"
