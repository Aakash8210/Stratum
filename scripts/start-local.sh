#!/usr/bin/env bash
# One-command local startup for STRATUM (MongoDB on 27018 + FastAPI + Worker + Vite).
# Reuses an existing MongoDB on 127.0.0.1:27018 without deleting data or launching duplicates.
set -euo pipefail
ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

if [[ ! -x backend/.venv/bin/python ]]; then
  echo "Backend environment missing. Run: cd backend && uv sync" >&2
  exit 1
fi
if [[ ! -d frontend/node_modules ]]; then
  echo "Frontend dependencies missing. Run: cd frontend && npm ci" >&2
  exit 1
fi

export MONGODB_URI="${MONGODB_URI:-mongodb://127.0.0.1:27018}"
export MONGODB_DATABASE="${MONGODB_DATABASE:-stratum}"
export API_PROXY_TARGET="${API_PROXY_TARGET:-http://127.0.0.1:8000}"

mongo_pid=""
if ! backend/.venv/bin/python -c "import socket; s=socket.create_connection(('127.0.0.1', 27018), 0.5); s.close()" 2>/dev/null; then
  mkdir -p "$ROOT/.runtime/mongodb"
  mongod --dbpath "$ROOT/.runtime/mongodb" --bind_ip 127.0.0.1 --port 27018 --logpath "$ROOT/.runtime/mongodb.log" &
  mongo_pid=$!
  for _ in $(seq 1 30); do
    if backend/.venv/bin/python -c "import socket; s=socket.create_connection(('127.0.0.1', 27018), 0.5); s.close()" 2>/dev/null; then
      break
    fi
    sleep 0.2
  done
else
  printf '%s\n' "Reusing existing MongoDB on 127.0.0.1:27018"
fi

backend/.venv/bin/python -m uvicorn stratum.main:app --host 127.0.0.1 --port 8000 &
api_pid=$!

backend/.venv/bin/python -m stratum.worker &
worker_pid=$!

(cd frontend && npm run dev -- --host 127.0.0.1) &
web_pid=$!

cleanup() {
  kill "$api_pid" "$worker_pid" "$web_pid" 2>/dev/null || true
  if [[ -n "$mongo_pid" ]]; then
    kill "$mongo_pid" 2>/dev/null || true
  fi
}
trap cleanup EXIT INT TERM

printf '%s\n' "STRATUM: http://127.0.0.1:5173 | API: http://127.0.0.1:8000/docs"
wait "$api_pid" "$worker_pid" "$web_pid"
