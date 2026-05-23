#!/bin/sh
# Bootstrap for the site-check MCP server.
# Builds on first launch if dist/index.js is missing, then execs node.
set -e

DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$DIR"

if [ ! -f "dist/index.js" ] || [ ! -d "node_modules" ]; then
  echo "[site-check-mcp] First-run build (this may take ~30 seconds)..." >&2
  npm install --silent --no-audit --no-fund
  npm run build --silent
fi

exec node dist/index.js
