@echo off
setlocal
cd /d "%~dp0"

echo [PureLuker] Pulling latest source...
git pull --ff-only || exit /b 1

echo [PureLuker] Updating dependencies and upstream Luker...
call npm ci || exit /b 1
call npm run fetch-upstream || exit /b 1
pushd .upstream
call npm ci --omit=dev --ignore-scripts --no-audit --no-fund || (popd & exit /b 1)
popd
call npm run build || exit /b 1

node scripts\serve-static.mjs
