# PureLuker

PureLuker is a completely standalone, pure-glue, backend-free static **Web/PWA** shell for [`funnycups/Luker`](https://github.com/funnycups/Luker).

- **Web App**: https://jiozhaoyue.github.io/PureLuker/
- **Docs Site (Luker editorial dark theme)**: https://jiozhaoyue.github.io/PureLuker/docs/
- **Release (single rolling prerelease `0.0.1`)**: https://github.com/jiozhaoyue/PureLuker/releases/tag/0.0.1
- **Docker Image**: `ghcr.io/jiozhaoyue/pureluker:0.0.1` (`:latest`)

## Architecture

- **Zero upstream source & zero `dist/` in git**: Only lightweight TypeScript shim glue, build scripts, icons, and CI workflows live in this repo. All artifacts (`dist/web`, zip release, Docker image) are produced strictly by CI.
- **Full i18n dynamic rebranding**: All 16 upstream `locales/*.json` packs follow `funnycups/Luker` automatically and replace display references of `Luker` → `PureLuker` while preserving URLs and code identifiers.
- **Original B&W vector silhouette icons**: Preserved verbatim from upstream.
- **Honest route contracts**: `scripts/scan-contracts.mjs` inspects the **actual** registered Hono router routes (no prefix false-greens), and `scripts/generate-docs.mjs` builds the docs capability & backend-required matrix from a single source of truth.

```mermaid
flowchart LR
  UI["Upstream Luker UI (fetched at CI)"] --> SHIM["PureLuker Shim (Hono + idb)"]
  SHIM --> IDB["IndexedDB (CRUD / State / VFS / Vectors)"]
  SHIM --> M1["Direct CORS API (e.g. Official Gemini API)"]
  SHIM --> M2["Remote Proxy (PT/PL v1)"]
  SHIM --> M3["Native Backend (ST / Luker API)"]
  SHIM --> M4["Generic Bridge (window.__PURELUKER_BRIDGE__)"]
```

## Four Transport Modes

1. **Frontend Direct (default)**: Local `IndexedDB` storage + CORS-enabled APIs (including official Google Gemini OpenAI-compatible endpoint).
2. **Remote Proxy (`PT/PL v1`)**: Connects to any server implementing `pure-tavern-generation-proxy` or `pure-luker-generation-proxy` v1 (`GET /v1/health`, `POST /v1/proxy`).
3. **Native Backend (`ST / Luker`)**: Forwards `/api/*` directly to any running SillyTavern, Luker, or compatible server (CORS required on the target server).
4. **Generic Bridge (`window.__PURELUKER_BRIDGE__`)**: Completely site-agnostic protocol allowing any optional companion userscript/extension to mount CORS-free `fetch` or `chatCompletions`.

## Development & Verification

```bash
npm ci
npm run fetch-upstream
npm run verify
```

`npm run verify` runs `tsc --noEmit`, actual-route contract scanning, `esbuild` build (including all 16 i18n packs & Luker-style Docs site generation), `vitest`, and headless Chromium subpath E2E verification.

## License

AGPL-3.0. See [LICENSE](./LICENSE). Upstream UI and assets are fetched at build time from [`funnycups/Luker`](https://github.com/funnycups/Luker) under AGPL-3.0.
