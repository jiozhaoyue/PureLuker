# PureLuker & AIStudioBridge Architecture & Execution Plan

**English** | [简体中文](./README_cn.md)

- [x] **Phase 1.1**: ASB live verification with read-only cloned Edge main profile (`xvfb-run`), real account-aware `ListModels` (51 raw -> 26 callable), `gemini-3-flash-preview` (3f) streaming & non-streaming verified.
- [x] **Phase 1.2**: PureLuker full dynamic Single-File HTML (`scripts/build-singlefile.mjs`, zero stripping, zero manual tables, wired into CI Release + `SHA256SUMS.txt` + SLSA Attestation, HTTP Edge boot verified).
- [x] **Phase 1.3**: Full EN default + `_cn` i18n docs across PureLuker & AIStudioBridge (`README.md`/`README_cn.md`, `RELEASING.md`/`RELEASING_cn.md`, bilingual descriptions & docs sites).
- [x] **Phase 2.1**: PureLuker full backup/export/import (`src/shim/backup-archive.ts`: SHA-256 `manifest.json` + path traversal guard + pre-import local recovery point + 4 conflict strategies + `data/default-user/` interop + multi-profile IDB isolation in `src/shim/store.ts`).
- [x] **Phase 2.2**: PureLuker pure-frontend third-party extension installer (`src/shim/extension-installer.ts`: `jsDelivr` -> `raw.githubusercontent.com` + IndexedDB VFS mount at `/scripts/extensions/third-party/*`).
- [x] **Phase 2.3**: Upgrade `scripts/scan-contracts.mjs` with upstream DOM/asset baseline contract checks (`verifyUpstreamDomAndAssets`).
- [x] **Phase 3.1**: `proxy/` stateless CORS forwarder (zero-dep Node.js + single-file Go + Python FastAPI, live-verified).
- [x] **Phase 3.2**: `apps/vscode-extension` (VSIX Webview + token-authenticated localhost SSE proxy + `.github/workflows/vscode-vsix.yml`).
- [x] **Phase 3.3**: Tauri 2 thin-shell `reqwest` HTTP/SSE bridge (`src-tauri/src/lib.rs`) + `.github/workflows/desktop-bundles.yml`.
- [x] **Phase 3.4**: Unified full-stack Tauri 2 mobile shell (`src-tauri/src/lib.rs` shared across Desktop, Android, and iOS via `.github/workflows/_mobile-tauri.yml`, orchestrated by `.github/workflows/release.yml`).
- [x] **Phase 3.5**: `apps/harmony` (HarmonyOS NEXT ArkTS Stage + ArkWeb `rawfile` + `LocalBackendProxy.ets` NetworkKit bridge + `.github/workflows/harmony-hap.yml`).
