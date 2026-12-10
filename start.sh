#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

if ! command -v node >/dev/null 2>&1; then
    echo "Error: Node.js is required but was not found in PATH." >&2
    exit 1
fi

if ! command -v npm >/dev/null 2>&1; then
    echo "Error: npm is required but was not found in PATH." >&2
    exit 1
fi

bash "$ROOT_DIR/scripts/update-npm-tools.sh"

mkdir -p "$ROOT_DIR/.bin"
LOG_FILE="$ROOT_DIR/.bin/server.log"
nohup node "$ROOT_DIR/server/scripts/main.js" >"$LOG_FILE" 2>&1 </dev/null &
SERVER_PID=$!

echo "Server started with PID $SERVER_PID. Log: $LOG_FILE"
if command -v xdg-open >/dev/null 2>&1; then
    xdg-open "http://localhost:3000" >/dev/null 2>&1 &
fi
