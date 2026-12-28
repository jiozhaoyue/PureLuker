---
title: "RFC: PureLuker Unified Dual-Engine Host Architecture, Single Host Anchor & Distribution Boundaries"
status: Implemented
created: 2026-12-28
scope: Architecture / Distribution / Host Contract / CLI / Docs Governance
---

# RFC: PureLuker Unified Dual-Engine Host Architecture, Single Host Anchor & Distribution Boundaries

- **Status**: `Implemented` (Verified across build, unit/boundary gates, Tauri compile, and CLI live smoke)
- **Scope**: Unified build pipeline, Web/PWA, Tauri Desktop & Mobile, Full MV3 Browser Extension, Single-File HTML, CLI / Docker, and automated docs-sync governance

---

## 1. Motivation & Repository Boundaries

### 1.1 Current Pain Points
Maintaining parallel build tracks for `dist/web` (Luker at `/`) and `dist/sillytavern` (PureTavern at `/st/`) causes four structural issues:
1. **Duplicate payload & cache footprint**: The two builds total **75.21 MB** (`dist/web` 42.94 MB + `dist/sillytavern` 32.27 MB) despite sharing identical fonts, libraries, and tokenizers.
2. **Doubled release matrix**: CI workflows, desktop/mobile packages, Docker/CLI distributions, Obtainium/AltStore feeds, and package manager manifests are duplicated.
3. **Fragmented host UI injections**: Transport controls, update notices, overlays, and settings are injected across multiple upstream DOM locations, making them brittle across Luker and SillyTavern.
4. **Role drift in browser extras**: Legacy `.user.js` userscripts and thin launcher extensions blur boundaries with dedicated CORS bridging tools.

### 1.2 Strict Repository Boundaries
- **Sole responsibility of `PureLuker`**: **Pure-frontend dual-engine host shell (Luker ↔ SillyTavern) + connect to any backend (in-browser VFS backend / any remote ST or Luker server / native thin shell)**.
- **CORS bridging belongs exclusively to `Tavern-CORS-Bridge` (TCB)**: `PureLuker` does not build a competing CORS companion extension or CORS userscript; it only consumes external proxies or TCB through neutral transport interfaces.
- **Userscript (`.user.js`) retired**: Mid-page injection of `pure-shim.js` into unmodified ST/Luker sites is retired. Connecting to upstream servers is initiated directly from `PureLuker` host surfaces (Web/PWA, Full Extension, Tauri App, CLI).

---

## 2. Shared Base + Delta Manifests vs. Runtime DOM Overlaying

### 2.1 Measured Asset Breakdown
Exact file-hash comparison between `.upstream/public` (Luker) and `.upstream-sillytavern/public` (SillyTavern):

| Asset Group | Measured Size | Target Layout |
| :--- | :--- | :--- |
| Identical `public/` files (368 files) | 15.91 MB (`webfonts` 9.25 MB, `scripts` 3.16 MB, `lib` 2.51 MB, `img` 0.76 MB) | Deduplicated into `common/` |
| `tiktoken.browser.js` (identical) | 5.47 MB | Deduplicated into `common/` |
| `pureluker-shim.js` + host settings UI | ~0.14 MB | Single runtime-aware bundle |
| **Total Shared Base (`common/`)** | **~21.5 MB (stored once)** | Shared across engines |
| Full SillyTavern delta over base | 9.29 MB frontend diff + 2.11 MB `backend.js` + 2.28 MB `overlay.json` = **13.7 MB (< 3.5 MB gzipped)** | `engines/sillytavern/` |
| Full Luker delta over base | 210 modified + 851 Luker-only files + 3.70 MB `backend.js` + 2.60 MB `overlay.json` | `engines/luker/` |

**Conclusions**:
1. **Dual backends require dual frontends**: Luker's `index.html`, modular `script.js` (17 KB vs ST 508 KB), `lib.js` (0.8 KB vs 1.86 MB), and 210 modified frontend files have diverged from ST; runtime DOM overlaying on a live ST page is not viable.
2. **Negligible unified overhead**: Collapsing both tracks (75.21 MB) into one `dist/unified/` (~56 MB uncompressed) adds **< 3.5 MB compressed** to installers while eliminating the parallel `PureTavern` release line.

### 2.2 Industry Precedents
- **RetroArch (Single Shell + Multiple Cores)**: Unified shell, settings, and save directories with runtime core switching and per-core isolated configs.
- **VS Code (Workbench + Host Switching)**: Never mixes two DOM trees in one live page; keeps host shell unified and loads core runtimes cleanly.
- **Element / Mastodon / PWA version switching**: Switches Service Worker route tables followed by a clean page reload so globals, listeners, and CSS never leak.

---

## 3. Unified Output Layout & Hot-Switch Protocol

### 3.1 Unified Build Tree (`dist/unified/`)

```text
dist/unified/
├── common/                     # 21.5 MB shared static assets (stored once)
├── pureluker-shim.js           # Unified shim reading activeEngine at runtime
├── pureluker-settings.html/js  # Unified host settings page
├── sw.js                       # Web/PWA overlay router Service Worker
└── engines/
    ├── luker/
    │   ├── manifest.json       # Exact virtual-path -> common/ or engines/luker/files/ map
    │   ├── backend.js
    │   ├── overlay.json
    │   └── files/
    └── sillytavern/
        ├── manifest.json       # Exact virtual-path -> common/ or engines/sillytavern/files/ map
        ├── backend.js
        ├── overlay.json
        └── files/
```

Build-time exact `manifest.json` routing provides O(1) resolution with zero 404 probing and strict isolation of engine-exclusive files without tombstone blacklists.

### 3.2 App Hot-Switch (Tauri Desktop / Android / iOS)
- Installers bundle `dist/unified/` directly.
- `src-tauri/src/shell_server.rs` loads both `manifest.json` maps into memory and maintains an atomic `active_engine: RwLock<EngineId>` persisted in host config.
- **Switch sequence (< 300 ms, no process restart)**:
  1. Abort in-flight LLM streams;
  2. Call `await backend.flush()` to persist dirty VFS writes to IndexedDB;
  3. Snapshot current engine config slot;
  4. Invoke `desktop_shell_switch_engine(target)` (or `POST /__pureluker_engine` over LAN);
  5. Atomically flip `active_engine` in Rust;
  6. Reload WebView via `window.location.replace('/')`.

### 3.3 Web / PWA Hot-Switch & No-SW Fallback
- **Zero first-load overhead**: Boots `luker` by default; Service Worker precaches only `common/` + `engines/luker/`.
- **With Service Worker (HTTPS / `localhost`)**: Lazily fetches & caches `engines/sillytavern/` (~3.5 MB gzipped with progress), flushes VFS & snapshots config slot, persists `activeEngine` to IndexedDB + `localStorage`, sends `SWITCH_ENGINE` to SW and awaits `ACK`, then calls `window.location.replace('/')`. URL remains `/` with same-origin IndexedDB and Vault intact.
- **Without Service Worker (HTTP LAN IP / Private Mode)**: Static servers expose same-origin `/__engine/luker/` and `/__engine/sillytavern/`; when `navigator.serviceWorker.controller` is absent, the shim routes to the matching same-origin prefix while preserving shared IndexedDB.

---

## 4. Shared Data Layer & Engine Config Slots

Luker's browser `fs` storage mode uses `FsEngine` directly on `/app/data/<user>/` (`chats/`, `characters/`, `worlds/`, `presets/`, `User Avatars/`, `backups/`), matching SillyTavern's directory layout.

- **Shared in place (zero migration)**: Chats, characters, lorebooks, presets, avatars, multi-user directories, and WebCrypto Vault.
- **Per-engine config slots**: `/app/config.yaml` and third-party extension states are snapshotted to `/app/.pureluker/engine-slots/<engine>/` on switch. `settings.json` stays shared with automatic `settings.<engine>.bak.json` backup and lightweight field sanitization to prevent cross-engine corruption.

---

## 5. Single Host Anchor Contract

To eliminate scattered DOM injections across upstream panels:

1. **Exactly one mount point (`#pureluker_host_anchor`)**: Mounted at the end of `#top-settings-holder` (shared by both Luker and SillyTavern) as a native-styled top-bar icon showing the active engine. Falls back to a fixed bottom-right pill only if upstream DOM fails to mount.
2. **Shadow DOM Host Control Center**: Clicking the anchor opens a CSS-isolated Shadow DOM drawer with 4 tabs:
   - **Engine**: Luker ↔ SillyTavern status, offline cache status, one-click switch;
   - **Backend & Connection**: Local VFS / any remote ST or Luker backend / native shell, proxy config;
   - **Security & Privacy**: WebCrypto Vault, local multi-user accounts, outbound endpoint authorization;
   - **Diagnostics**: Access/error logs, Safe Mode, cache management.
3. **Native escape hatch (Tauri)**: System tray menu and standalone `pureluker-settings.html` expose engine switching and Safe Mode even if an engine frontend fails to render.
4. **Explicit exclusions (not counted as extra injections)**: Declarative brand link rewriting (`branding.ts`) and reusing native upstream buttons (e.g., native export buttons).
5. **Retirement of legacy scattered panels**: Existing injections into `luker_endpoint_settings_row` and ad-hoc panels migrate into the unified Host Control Center.

---

## 6. Distribution Matrix & Platform Limits

| Surface | Role | Dual-Engine Switch | Remote Backends | Persistence | Boundaries |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Web / PWA** | Single unified site (`dist/unified/`) | Yes (SW lazy-load) | Yes | Reliable (HTTPS / `localhost`) | Retires separate `/st/` site |
| **Tauri Desktop / Mobile** | Single unified native shell | Yes (Rust map, < 300 ms) | Yes + LAN share | Reliable | +~3.5 MB compressed; retires separate PureTavern installers |
| **Browser Extension (Full MV3)** | Permanent offline dual-engine browser shell | Yes (same-origin) | Yes | Reliable (`chrome-extension://`) | Replaces thin launcher; no `<all_urls>`, does not duplicate TCB |
| **Single-File HTML** | Portable offline single-file shell | Yes (dual archive, reload switch, +~4.7 MB) | Yes | **Unreliable** on `file://` | Optional `--engine=` single-core build; `file://` for emergency/remote use only |
| **CLI / Docker** | Self-hosted serving & in-place workspace mount | Yes | Yes + local `./data` | Reliable (`localhost` / disk) | See Section 7 |
| **Userscript (`.user.js`)** | **Retired** | — | — | — | Eliminates brittle mid-page shim injection |

### 6.1 `file://` & Worker Boundaries
- **`file://` hard browser limits**: Service Workers are forbidden; opaque (`null`) origins isolate/evict IndexedDB across path or browser changes; native relative ESM imports fail CORS (requiring Single-File `Blob URL` hydration); direct AI API requests send `Origin: null` and fail CORS.
- **Local Web Worker**: Moving `pureluker-backend.js` into a same-origin Web Worker (or `Blob URL` Worker under `file://`) is feasible and recommended for UI responsiveness, though `file://` persistence limits still apply.
- **Cloudflare Worker**: Viable as a stateless CORS relay, **not** as a full ST/Luker Node backend.

---

## 7. One-Command In-Place CLI Switching

Extending `@jiozhaoyue/pureluker` for any existing local or remote SillyTavern / Luker directory without polluting its `git` tree:

1. **Zero-mutation live mount (default)**:
   ```bash
   npx @jiozhaoyue/pureluker
   ```
   Auto-detects `config.yaml` + `data/` in the working directory, serves `dist/unified/`, and mounts the real local `data/` & `config.yaml` without touching `src/` or `public/`.
2. **Persistent switch & clean revert**:
   ```bash
   npx @jiozhaoyue/pureluker enable    # Writes isolated launcher/config into .pureluker/ only
   npx @jiozhaoyue/pureluker disable   # Removes .pureluker/ cleanly with zero residue
   ```

---

## 8. Docs-Code Consistency Governance

1. **Two-track docs lifecycle**: Unimplemented designs live in `docs/rfcs/<topic>.md` (`Status: Proposed`); published `docs/` describes only verified capabilities and is updated in the same commit that marks an RFC `Implemented`.
2. **Single Source of Truth (`contracts/` → `docs/`)**: Machine-readable manifests drive both runtime checks and auto-generated tables in `docs/CompatibilityMatrix.md` and `docs/pl-injections.md`.
3. **CI drift gate (`npm run check:docs-sync`)**: Blocks merge if generated doc blocks diverge from contract sources.
4. **Docs-as-Tests**: Every contract rule in `FrontendHostContract.md` (including strictly 1 `#pureluker_host_anchor` node and lossless Luker ↔ ST switch) is enforced by automated E2E/unit assertions.

---

## 9. Phased Rollout Plan (Post-Approval)

1. **Phase 1**: Add `contracts/` SSOT files, `scripts/check-docs-sync.mjs`, and DOM single-anchor assertions.
2. **Phase 2**: Refactor `scripts/build.mjs` to emit `dist/unified/` (`common/` + `engines/*/manifest.json`) and retire userscript packaging.
3. **Phase 3**: Consolidate host UI into `#pureluker_host_anchor` + Shadow DOM control center; implement SW lazy switch, no-SW fallback, VFS engine config slots, and Tauri `shell_server.rs` hot-switch.
4. **Phase 4**: Upgrade extension to Full MV3 offline dual-engine bundle, enable dual-engine Single-File archive, add CLI `./data` auto-mount + `enable`/`disable`, and collapse parallel `PureTavern` CI tracks.
5. **Phase 5**: Run full `verify`, headless Chromium E2E, and Tauri smoke checks; promote docs to published `docs/` and mark this RFC `Implemented`.
