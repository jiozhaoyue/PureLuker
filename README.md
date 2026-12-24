# PureLuker

PureLuker is a browser-native, backend-free Web/PWA runtime for [`funnycups/Luker`](https://github.com/funnycups/Luker), built with **TypeScript (`strict: true`)**, **Hono**, **idb**, **esbuild**, and **Vitest**. It supports direct CORS-enabled APIs, **AIStudioBridge** cross-tab relay, and an optional **PureTavern-compatible Remote Backend Proxy**.

- **Web App**: https://jiozhaoyue.github.io/PureLuker/
- **Docs Site**: https://jiozhaoyue.github.io/PureLuker/docs/
- **Release (single rolling prerelease `0.0.1`)**: https://github.com/jiozhaoyue/PureLuker/releases/tag/0.0.1

## Architecture

- Zero Luker source files are committed to this repository; builds fetch the pinned upstream tag/commit from `upstream.lock.json`.
- Original Luker **black-and-white vector silhouette icons** are preserved verbatim without gradients or color inversion.
- Upstream branding/title/meta/manifest strings are **dynamically replaced** with `PureLuker` during build and runtime (without breaking internal JS/CSS identifiers).
- All versions stay locked at **`0.0.1`** with a **single rolling prerelease** (no version pile-up).

## Transport Modes (Including Remote Backend)

PureLuker includes a Connection Manager transport panel mirroring **PureTavern**:

1. **Frontend / AIStudioBridge (default)**: Data lives in browser `IndexedDB`. Chat completions use CORS-enabled API keys or the `AIStudioBridge` cross-tab relay.
2. **Remote Backend Proxy (`PT/PL v1`)**: Connects to any server implementing `pure-tavern-generation-proxy` or `pure-luker-generation-proxy` v1 (`GET /v1/health`, `POST /v1/proxy`), allowing you to reuse PureTavern's Go / Node.js / Python `remote-server` directly for SSE streaming and CORS bypass.

## Unavailable / Backend-Required Features

Pure frontend mode cannot run Node.js filesystem APIs, SQLite, git, or local media binaries. PureLuker handles these gracefully:

- Read-only discovery endpoints return clean empty shapes (`[]`, `{ configured: false, available: false }`) to avoid startup errors.
- Mutating backend-only endpoints return HTTP **`501 Not Implemented`** with `code: "PURELUKER_BACKEND_REQUIRED"` (never silent fake success).
- Inspect live status anytime via `GET /api/pureluker/capabilities` or read the full matrix in the [Docs Site](https://jiozhaoyue.github.io/PureLuker/docs/#unavailable-features).

| Feature | Frontend Mode | Notes |
| --- | --- | --- |
| Characters, Chats, World Info, Presets, Groups, Settings | Available | Persisted locally in `IndexedDB`. |
| Chat Completions & SSE Streaming | Bridge / API / Remote Backend | Requires CORS API key, `AIStudioBridge`, or Remote Backend Proxy. |
| Tokenizers | Approximate | Uses lightweight estimator (`approximate: true`). |
| Server-side Extensions (install/update/git) | Unavailable (`501`) | Requires Node.js filesystem & git. |
| Sync, SQLite Memory Graph, Multi-Agent Runtime | Unavailable (`501`) | Requires server DB/background workers. |
| Local Media Gen / TTS / STT / File Processing | Unavailable (`501`) | Requires local binaries or server disk storage. |

## Development & Verification

```bash
npm ci
npm run fetch-upstream
npm run verify
```

`npm run verify` runs `tsc --noEmit`, contract scanning, `esbuild` build (app + docs site), `vitest`, and headless Chromium subpath E2E verification.

## License & Attribution

PureLuker is licensed under [AGPL-3.0](./LICENSE). Upstream UI and static assets are fetched at build time from [`funnycups/Luker`](https://github.com/funnycups/Luker) under AGPL-3.0.
