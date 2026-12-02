#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
mkdir -p "$ROOT/.runtime/mongodb"
exec mongod --dbpath "$ROOT/.runtime/mongodb" --bind_ip 127.0.0.1 --port 27018 --logpath "$ROOT/.runtime/mongodb.log"
