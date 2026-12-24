@echo off
setlocal
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo [PureLuker] Error: Node.js ^(^>=18^) is required.
  pause
  exit /b 1
)

if not exist node_modules (
  echo [PureLuker] Installing dependencies...
  call npm ci || exit /b 1
)

if not "%PURELUKER_SKIP_BUILD%"=="1" (
  call npm run fetch-upstream || exit /b 1
  if not exist .upstream\node_modules\lodash (
    pushd .upstream
    call npm ci --omit=dev --ignore-scripts --no-audit --no-fund || (popd & exit /b 1)
    popd
  )
  call npm run build || exit /b 1
)

node scripts\serve-static.mjs
