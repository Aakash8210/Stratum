#!/usr/bin/env bash
# Graceful shutdown for STRATUM-managed processes only.
# Stops frontend, worker, backend, and STRATUM's verified MongoDB (port 27018, .runtime/mongodb).
# Never stops port 27017 or externally managed databases. Preserves all data and artifacts.
set -euo pipefail

ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
PID_DIR="$ROOT/.runtime/pids"
mkdir -p "$PID_DIR"

stop_managed_pid() {
  local name="$1" pf="$2" pattern="$3"
  [[ -f "$pf" ]] || return 0
  local pid
  pid="$(cat "$pf" 2>/dev/null || true)"
  if [[ -z "$pid" ]] || ! kill -0 "$pid" 2>/dev/null; then
    rm -f "$pf"
    return 0
  fi

  local cmdline
  cmdline="$(ps -ww -p "$pid" -o command= 2>/dev/null || true)"
  if [[ -n "$pattern" && "$cmdline" != *"$pattern"* ]]; then
    echo "Skipping $name (PID $pid does not match expected command: $cmdline)"
    rm -f "$pf"
    return 0
  fi

  kill -TERM "$pid" 2>/dev/null || true
  for _ in $(seq 1 25); do
    kill -0 "$pid" 2>/dev/null || break
    sleep 0.2
  done
  if kill -0 "$pid" 2>/dev/null; then
    kill -KILL "$pid" 2>/dev/null || true
  fi
  rm -f "$pf"
  printf 'Stopped %s (PID %s)\n' "$name" "$pid"
}

is_stratum_mongod() {
  local pid="$1"
  [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null || return 1
  local owner cmd
  owner="$(ps -ww -p "$pid" -o user= 2>/dev/null | tr -d ' ')"
  cmd="$(ps -ww -p "$pid" -o command= 2>/dev/null || true)"
  [[ "$owner" == "$(id -un)" && "$cmd" == *"mongod"* && "$cmd" == *"--port 27018"* && "$cmd" == *"--dbpath $ROOT/.runtime/mongodb"* ]]
}

stop_managed_pid "frontend" "$PID_DIR/frontend.pid" "vite"
stop_managed_pid "worker" "$PID_DIR/worker.pid" "stratum.worker"
stop_managed_pid "api" "$PID_DIR/api.pid" "uvicorn"

# Fallback cleanup for STRATUM-owned processes on managed ports or worker cmdline
# (e.g. if PID file was stale or a process was launched by an agent/test).
stop_stratum_port() {
  local name="$1" port="$2" pattern="$3"
  local pids
  pids="$(lsof -nP -iTCP:"$port" -sTCP:LISTEN -t 2>/dev/null || true)"
  for pid in $pids; do
    local cmdline
    cmdline="$(ps -ww -p "$pid" -o command= 2>/dev/null || true)"
    if [[ "$cmdline" == *"$ROOT"* && "$cmdline" == *"$pattern"* ]]; then
      kill -TERM "$pid" 2>/dev/null || true
      for _ in $(seq 1 25); do
        kill -0 "$pid" 2>/dev/null || break
        sleep 0.2
      done
      if kill -0 "$pid" 2>/dev/null; then
        kill -KILL "$pid" 2>/dev/null || true
      fi
      printf 'Stopped orphaned %s (PID %s)\n' "$name" "$pid"
    fi
  done
}

stop_stratum_port "frontend" 5173 "vite"
stop_stratum_port "api" 8000 "uvicorn"

for wpid in $(pgrep -f "$ROOT/backend/.venv/bin/python -m stratum.worker" 2>/dev/null || true); do
  kill -TERM "$wpid" 2>/dev/null || true
  for _ in $(seq 1 25); do
    kill -0 "$wpid" 2>/dev/null || break
    sleep 0.2
  done
  if kill -0 "$wpid" 2>/dev/null; then
    kill -KILL "$wpid" 2>/dev/null || true
  fi
  printf 'Stopped orphaned worker (PID %s)\n' "$wpid"
done

mpid=""
if [[ -f "$PID_DIR/mongodb.pid" ]]; then
  mpid="$(cat "$PID_DIR/mongodb.pid" 2>/dev/null || true)"
fi
if [[ -z "$mpid" ]] || ! kill -0 "$mpid" 2>/dev/null; then
  mpid="$(lsof -nP -iTCP:27018 -sTCP:LISTEN -t 2>/dev/null | head -n1 || true)"
fi

if [[ -n "$mpid" ]] && is_stratum_mongod "$mpid"; then
  kill -TERM "$mpid" 2>/dev/null || true
  for _ in $(seq 1 30); do
    kill -0 "$mpid" 2>/dev/null || break
    sleep 0.2
  done
  if kill -0 "$mpid" 2>/dev/null; then
    kill -KILL "$mpid" 2>/dev/null || true
  fi
  rm -f "$PID_DIR/mongodb.pid"
  printf 'Stopped mongodb (PID %s)\n' "$mpid"
else
  rm -f "$PID_DIR/mongodb.pid"
fi

echo "STRATUM shutdown complete. Database records and artifacts preserved."
