#!/usr/bin/env sh
set -eu

URL="${RELAYWEAVE_URL:-http://127.0.0.1:8787}"

curl -sS "$URL/v1/chat/completions" \
  -H "Content-Type: application/json" \
  -d '{"model":"auto:fallback","messages":[{"role":"user","content":"Hello from curl"}]}' | cat
echo
