#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

echo "[PureLuker] Pulling latest source..."
git pull --ff-only

echo "[PureLuker] Updating dependencies & upstream Luker..."
npm ci
PURELUKER_UPSTREAM_REF="${PURELUKER_UPSTREAM_REF:-}" npm run fetch-upstream
(cd .upstream && npm ci --omit=dev --ignore-scripts --no-audit --no-fund)
npm run build

exec node scripts/serve-static.mjs
