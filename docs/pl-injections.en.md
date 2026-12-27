# PureLuker Injections & Patches Inventory

This document records every runtime module, API hook, and build-time patch that **PureLuker (PL)** injects on top of upstream [funnycups/Luker](https://github.com/funnycups/Luker) so all differences remain auditable and aligned with upstream releases.

## 1. Runtime Fetch & Virtual Backend Hooks (`src/shim/entry.ts`)

| Injection Point | Purpose | Files |
| --- | --- | --- |
| `globalThis.fetch` interceptor | Routes `/api/*` and user-data requests to the in-browser virtual backend (`pureluker-backend.js`), remote backend, or native thin shell. | `src/shim/entry.ts` |
| `/api/pureluker/capabilities` | Exposes PureLuker runtime mode (`pure` / `remote` / `native`), VFS state, and host capability declarations. | `src/shim/entry.ts` |
| `/api/users/whats-new` response hook | Prepends a dedicated **PureLuker** summary section and link to this doc inside Luker's What's New modal without altering upstream sections. | `src/shim/entry.ts`, `src/shim/update-center-adapter.ts` |
| LAN HTTP `crypto.randomUUID` polyfill | Polyfills `crypto.randomUUID` on non-HTTPS LAN origins so upstream and extensions never throw. | `src/shim/entry.ts` |
| `smart-fetch` CORS transport | Routes cross-origin API calls through Cloudflare Worker / Node / Go / Python proxies or browser extension transport. | `src/shim/smart-fetch.ts` |

## 2. Update Center & Branding Injections

| Injection Point | Purpose | Files |
| --- | --- | --- |
| Update ring injection (`pages-auto` / `local-fs`) | Injects `Pages Auto-Update (SW + Releases)` and `Local FS / Offline Locked` rings into Luker's Update Center and onboarding modal. | `src/shim/update-center-adapter.ts` |
| Declarative brand link rewriting | Points repository/issue links to `jiozhaoyue/PureLuker` while keeping docs/community links configurable. | `src/shim/branding.ts`, `targets/luker.json` |

## 3. Storage, First-Run & Multi-Shell Injections

| Injection Point | Purpose | Files |
| --- | --- | --- |
| IndexedDB + OPFS VFS | Replaces Node `fs` with browser-native persistence, recovery snapshots, and raw binary media storage. | `src/runtime/vfs/index.ts`, `src/shim/opfs-storage.ts` |
| First-run SD probe suppression | Adds `stable-diffusion` to `disabledExtensions` only on fresh `default-user/settings.json` seed to eliminate startup `localhost:7860` connection errors. | `src/runtime/vfs/index.ts` |
| Multi-target packaging & shells | Supports static Web/PWA, Single-File HTML (`lite`/`full`), Tauri 2 desktop/mobile thin shell, and Multi-WebView glue. | `src/shim/host-sync.ts`, `src/shim/multi-webview.ts`, `src-tauri/src/lib.rs` |
