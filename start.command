#!/bin/zsh
set -e

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_DIR"
URL="http://127.0.0.1:17321"

if curl -sf "$URL/api/health" >/dev/null; then
  open "$URL"
  exit 0
fi

dart run bin/server.dart &
SERVER_PID=$!

for _ in {1..30}; do
  if curl -sf "$URL/api/health" >/dev/null; then
    open "$URL"
    wait "$SERVER_PID"
    exit 0
  fi
  sleep 0.25
done

echo "Device Center 启动失败，请检查 Dart、ADB 或 Xcode 环境。"
kill "$SERVER_PID" 2>/dev/null || true
exit 1
