#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "[PureLuker] Error: Node.js (>=18) is required." >&2
  exit 1
fi

if [ ! -d node_modules ]; then
  echo "[PureLuker] Installing dependencies..."
  npm ci
fi

if [ "${PURELUKER_SKIP_BUILD:-0}" != "1" ]; then
  npm run fetch-upstream
  if [ ! -d .upstream/node_modules/lodash ]; then
    (cd .upstream && npm ci --omit=dev --ignore-scripts --no-audit --no-fund)
  fi
  npm run build
fi

exec node scripts/serve-static.mjs
