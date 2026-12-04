#!/usr/bin/env bash
# Root one-command startup for STRATUM (Native macOS/Linux, zero-Docker, zero-sudo).
set -euo pipefail

ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
PID_DIR="$ROOT/.runtime/pids"
LOG_DIR="$ROOT/.runtime/logs"
mkdir -p "$PID_DIR" "$LOG_DIR"

if [[ -f "$ROOT/.env" ]]; then
  set -a
  # shellcheck disable=SC1091
  source "$ROOT/.env"
  set +a
fi

export MONGODB_URI="${MONGODB_URI:-mongodb://127.0.0.1:27018}"
export MONGODB_DATABASE="${MONGODB_DATABASE:-stratum}"
IS_LOCAL_MONGODB=0
if [[ "$MONGODB_URI" == mongodb://127.0.0.1* || "$MONGODB_URI" == mongodb://localhost* || "$MONGODB_URI" == "mongodb://[::1]"* ]]; then
  IS_LOCAL_MONGODB=1
  export MONGODB_TIMEOUT_MS="${MONGODB_TIMEOUT_MS:-2000}"
else
  export MONGODB_TIMEOUT_MS="${MONGODB_TIMEOUT_MS:-10000}"
fi
if [[ -z "${ARTIFACT_DIR:-}" ]]; then
  export ARTIFACT_DIR="$ROOT/.runtime/artifacts/ml"
elif [[ "${ARTIFACT_DIR}" != /* ]]; then
  export ARTIFACT_DIR="$ROOT/${ARTIFACT_DIR}"
fi
export AUTH_MODE="${AUTH_MODE:-local_dev}"
export API_PROXY_TARGET="${API_PROXY_TARGET:-http://127.0.0.1:8000}"

is_pid_alive() {
  local pf="$1"
  [[ -f "$pf" ]] || return 1
  local pid
  pid="$(cat "$pf" 2>/dev/null || true)"
  [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null
}

port_open() {
  local host="$1" port="$2"
  if [[ -x "$ROOT/backend/.venv/bin/python" ]]; then
    "$ROOT/backend/.venv/bin/python" -c "import socket; s=socket.create_connection(('$host', $port), 0.5); s.close()" 2>/dev/null
  else
    python3 -c "import socket; s=socket.create_connection(('$host', $port), 0.5); s.close()" 2>/dev/null
  fi
}

# 1. Prerequisites & lockfile dependency bootstrap
command -v node >/dev/null 2>&1 || { echo "Error: Node.js is required." >&2; exit 1; }
command -v npm >/dev/null 2>&1 || { echo "Error: npm is required." >&2; exit 1; }

if [[ ! -x "$ROOT/backend/.venv/bin/python" ]]; then
  command -v uv >/dev/null 2>&1 || { echo "Error: uv is required to initialize backend/.venv." >&2; exit 1; }
  echo "Installing backend dependencies from uv.lock..."
  (cd "$ROOT/backend" && uv sync --frozen --extra dev)
fi

if [[ ! -d "$ROOT/frontend/node_modules" ]]; then
  echo "Installing frontend dependencies from package-lock.json..."
  (cd "$ROOT/frontend" && npm ci)
fi

# 2. Prevent duplicate STRATUM instances
if is_pid_alive "$PID_DIR/api.pid" && is_pid_alive "$PID_DIR/worker.pid" && is_pid_alive "$PID_DIR/frontend.pid"; then
  echo "STRATUM is already running."
  printf '  App UI:   http://127.0.0.1:5173\n'
  printf '  API Docs: http://127.0.0.1:8000/docs\n'
  if [[ "$IS_LOCAL_MONGODB" -eq 1 ]]; then
  printf '  Compass:  %s\n' "$MONGODB_URI"
else
  printf '  MongoDB:  Remote/Atlas configured (URI redacted)\n'
fi
  printf '  Database: %s\n' "$MONGODB_DATABASE"
  exit 0
fi

started_pids=()
rollback() {
  for pf in "${started_pids[@]}"; do
    if is_pid_alive "$pf"; then
      kill "$(cat "$pf")" 2>/dev/null || true
    fi
    rm -f "$pf"
  done
}
trap 'echo "Startup failed. Check logs in $LOG_DIR" >&2; rollback' ERR

# 3. Port conflict checks for API (8000) and Frontend (5173)
if ! is_pid_alive "$PID_DIR/api.pid" && port_open 127.0.0.1 8000; then
  echo "Error: Port 8000 is already in use by an external process. Stop it or run ./stop.sh first." >&2
  exit 1
fi
if ! is_pid_alive "$PID_DIR/frontend.pid" && port_open 127.0.0.1 5173; then
  echo "Error: Port 5173 is already in use by an external process. Stop it or run ./stop.sh first." >&2
  exit 1
fi

is_stratum_mongod() {
  local pid="$1"
  [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null || return 1
  local owner cmd
  owner="$(ps -ww -p "$pid" -o user= 2>/dev/null | tr -d ' ')"
  cmd="$(ps -ww -p "$pid" -o command= 2>/dev/null || true)"
  [[ "$owner" == "$(id -un)" && "$cmd" == *"mongod"* && "$cmd" == *"--port 27018"* && "$cmd" == *"--dbpath $ROOT/.runtime/mongodb"* ]]
}

# 4. Reuse verified STRATUM MongoDB on 27018 or start project-local mongod (only for local URIs)
if [[ "$IS_LOCAL_MONGODB" -eq 0 ]]; then
  echo "Using remote/Atlas MongoDB URI (skipping local mongod startup)."
elif port_open 127.0.0.1 27018; then
  existing_mpid="$(lsof -nP -iTCP:27018 -sTCP:LISTEN -t 2>/dev/null | head -n1 || true)"
  if [[ -n "$existing_mpid" ]] && is_stratum_mongod "$existing_mpid"; then
    echo "$existing_mpid" > "$PID_DIR/mongodb.pid"
    echo "Reusing verified STRATUM MongoDB (PID $existing_mpid) on 127.0.0.1:27018."
  else
    echo "Error: Port 27018 is in use by an external process (PID ${existing_mpid:-unknown}), not STRATUM's $ROOT/.runtime/mongodb." >&2
    exit 1
  fi
else
  command -v mongod >/dev/null 2>&1 || { echo "Error: mongod not found and port 27018 is not listening." >&2; exit 1; }
  mkdir -p "$ROOT/.runtime/mongodb"
  nohup mongod --dbpath "$ROOT/.runtime/mongodb" --bind_ip 127.0.0.1 --port 27018 --logpath "$ROOT/.runtime/mongodb.log" </dev/null >/dev/null 2>&1 &
  echo $! > "$PID_DIR/mongodb.pid"
  started_pids+=("$PID_DIR/mongodb.pid")
  for _ in $(seq 1 40); do
    port_open 127.0.0.1 27018 && break
    sleep 0.25
  done
  port_open 127.0.0.1 27018 || { echo "Error: MongoDB failed to listen on 27018." >&2; exit 1; }
fi

# 5. Start FastAPI backend
if ! is_pid_alive "$PID_DIR/api.pid"; then
  rm -f "$PID_DIR/api.pid"
  nohup "$ROOT/backend/.venv/bin/python" -m uvicorn stratum.main:app --host 127.0.0.1 --port 8000 </dev/null >"$LOG_DIR/api.log" 2>&1 &
  echo $! > "$PID_DIR/api.pid"
  started_pids+=("$PID_DIR/api.pid")
fi

# 6. Start Durable Worker
if ! is_pid_alive "$PID_DIR/worker.pid"; then
  rm -f "$PID_DIR/worker.pid"
  nohup "$ROOT/backend/.venv/bin/python" -m stratum.worker </dev/null >"$LOG_DIR/worker.log" 2>&1 &
  echo $! > "$PID_DIR/worker.pid"
  started_pids+=("$PID_DIR/worker.pid")
fi

# 7. Start Frontend (Vite)
if ! is_pid_alive "$PID_DIR/frontend.pid"; then
  rm -f "$PID_DIR/frontend.pid"
  "$ROOT/backend/.venv/bin/python" -c '
import os, subprocess, sys
root, log_path, pid_path = sys.argv[1], sys.argv[2], sys.argv[3]
logf = open(log_path, "ab")
env = os.environ.copy()
env["CI"] = "1"
p = subprocess.Popen(
    [os.path.join(root, "frontend/node_modules/.bin/vite"), os.path.join(root, "frontend"), "--host", "127.0.0.1"],
    cwd=os.path.join(root, "frontend"),
    stdin=subprocess.DEVNULL,
    stdout=logf,
    stderr=logf,
    env=env,
    start_new_session=True,
)
with open(pid_path, "w") as pf:
    pf.write(f"{p.pid}\n")
' "$ROOT" "$LOG_DIR/frontend.log" "$PID_DIR/frontend.pid"
  started_pids+=("$PID_DIR/frontend.pid")
fi

# 8. Verify readiness (/health/ready + Vite 5173)
for _ in $(seq 1 40); do
  if "$ROOT/backend/.venv/bin/python" -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health/ready', timeout=1)" 2>/dev/null && port_open 127.0.0.1 5173; then
    break
  fi
  sleep 0.25
done

"$ROOT/backend/.venv/bin/python" -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health/ready', timeout=2)" >/dev/null
port_open 127.0.0.1 5173

trap - ERR

if [[ "${STRATUM_NO_BROWSER:-0}" != "1" ]] && command -v open >/dev/null 2>&1; then
  open "http://127.0.0.1:5173" >/dev/null 2>&1 || true
fi

printf 'STRATUM started successfully.\n'
printf '  App UI:   http://127.0.0.1:5173\n'
printf '  API Docs: http://127.0.0.1:8000/docs\n'
if [[ "$IS_LOCAL_MONGODB" -eq 1 ]]; then
  printf '  Compass:  %s\n' "$MONGODB_URI"
else
  printf '  MongoDB:  Remote/Atlas configured (URI redacted)\n'
fi
printf '  Database: %s\n' "$MONGODB_DATABASE"
printf '  Logs:     %s\n' "$LOG_DIR"
