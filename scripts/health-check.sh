#!/usr/bin/env bash
# Non-destructive environment and health check for STRATUM local stack.
set -euo pipefail
ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

check_tcp() {
  local host="$1" port="$2" label="$3"
  if backend/.venv/bin/python -c "import socket; s=socket.create_connection(('$host', $port), 1.0); s.close()" 2>/dev/null; then
    printf '[OK] %s (%s:%s)\n' "$label" "$host" "$port"
  else
    printf '[FAIL] %s (%s:%s)\n' "$label" "$host" "$port" >&2
    return 1
  fi
}

if [[ -f "$ROOT/.env" ]]; then
  set -a
  # shellcheck disable=SC1091
  source "$ROOT/.env"
  set +a
fi
MONGODB_URI="${MONGODB_URI:-mongodb://127.0.0.1:27018}"

[[ -x backend/.venv/bin/python ]] || { echo "[FAIL] backend/.venv missing" >&2; exit 1; }
[[ -d frontend/node_modules ]] || { echo "[FAIL] frontend/node_modules missing" >&2; exit 1; }
printf '[OK] Local Python & Node environments present\n'

if [[ "$MONGODB_URI" == mongodb://127.0.0.1* || "$MONGODB_URI" == mongodb://localhost* || "$MONGODB_URI" == "mongodb://[::1]"* ]]; then
  check_tcp 127.0.0.1 27018 "MongoDB"
else
  printf '[OK] Remote/Atlas MongoDB configured (skipping local 27018 TCP check)\n'
fi
check_tcp 127.0.0.1 8000 "FastAPI"
check_tcp 127.0.0.1 5173 "Vite UI"

backend/.venv/bin/python -c "
import urllib.request, json
for path in ('/health/live', '/health/ready'):
    with urllib.request.urlopen('http://127.0.0.1:8000' + path, timeout=2) as r:
        print('[OK]', path, json.loads(r.read().decode()))
"
