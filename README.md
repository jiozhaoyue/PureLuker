# PureLuker

PureLuker is a completely standalone, pure-glue, backend-free static **Web/PWA + thin Desktop/APK** shell for [`funnycups/Luker`](https://github.com/funnycups/Luker). It keeps zero upstream source and zero `dist/` artifacts in git, and exposes Luker's **native standard OpenAI-compatible APIs** with zero proprietary bridge protocols.

> **重要提醒（AIStudioBridge / ASB 必读）**
> 如果你想配合 **AIStudioBridge（ASB）** 或其他 Chrome/Edge 扩展使用，**必须通过纯前端 + 真实浏览器运行**（本地静态服 / Docker 静态版 / GitHub Pages / Cloudflare Pages 等）。
> **桌面版（Tauri / Electron）与 Android APK 的 WebView 无法安装浏览器扩展，ASB 对桌面版和 APK 无效。**

- **Web App (Dev Preview)**: https://jiozhaoyue.github.io/PureLuker/
- **Docs Site**: https://jiozhaoyue.github.io/PureLuker/docs/
- **Releases (Stable / Prerelease)**: https://github.com/jiozhaoyue/PureLuker/releases
- **Docker Images**: `ghcr.io/jiozhaoyue/pureluker` (`:latest`, `:rc`/`:beta`/`:alpha`, `:dev`)
- **Release Rules**: [RELEASING.md](./RELEASING.md)

## Quick Start (Clone & Run — 对标上游 Luker 一键启动)

### Linux / macOS

```bash
git clone https://github.com/jiozhaoyue/PureLuker.git
cd PureLuker
./start.sh               # 首次自动安装依赖、拉取上游 Luker、构建并启动 http://127.0.0.1:8080/
# 后续一键拉新源码 + 构建 + 启动：
./UpdateAndStart.sh
# 始终追踪上游 Luker 最新 release 分支源码构建：
PURELUKER_UPSTREAM_REF=release ./start.sh
```

### Windows

```bat
Start.bat                :: 一键安装依赖、拉取上游、构建并启动
UpdateAndStart.bat       :: 一键 git pull + 更新上游 + 构建并启动
```

### Docker

```bash
# 拉取预构建镜像（通过 PURELUKER_TAG 选择 latest / rc / beta / dev / 具体版本）
docker compose up -d

# 始终基于本地源码最新构建运行（可选 PURELUKER_UPSTREAM_REF=release 拉最新上游）
docker compose -f docker-compose.dev.yml up --build -d
```

## Three-Track Versioning（三轨版本）

| 轨道 | 触发方式 | 产物 |
| --- | --- | --- |
| **正式版 Stable** | Tag `vX.Y.Z` | GitHub Release（Web zip + Tauri Win/Mac/Linux + Android APK）+ Docker `:X.Y.Z` / `:latest` |
| **预览版 Prerelease** | Tag `vX.Y.Z-{alpha,beta,rc}.N` | GitHub Prerelease + Docker `:rc` / `:beta` / `:alpha`（不覆盖 `:latest`） |
| **开发版 Dev（不发版）** | `main` 推送 / 本地源码 | GitHub Pages 实时预览 + Docker `:dev` + `start.sh` / `Start.bat`（不打 Release，不提交 `dist/`） |

详见 [RELEASING.md](./RELEASING.md)。

## Three Standard Transport Modes

1. **Frontend Direct (default)**: Local `IndexedDB` storage + standard `/v1/chat/completions` CORS fetch (forwards full standard preset parameters: `temperature`, `top_p`, `top_k`, `min_p`, penalties, `stop`, `seed`, `tools`, `tool_choice`, `response_format`, `reasoning_effort`).
2. **Remote Proxy (`PT/PL v1`)**: Connects to any server implementing `pure-tavern-generation-proxy` or `pure-luker-generation-proxy` v1 (`GET /v1/health`, `POST /v1/proxy`).
3. **Native Backend (`ST / Luker`)**: Forwards `/api/*` directly to any running SillyTavern, Luker, or compatible server (CORS required on the target server).

## Browser Capabilities vs Real Browser Limits

- **Pure browser works (no Node backend needed)**:
  - Characters, Chats, Groups, World Info, Presets, Themes, Quick Replies, Settings, Secrets, Avatars, Assets, Sprites, Moving UI, Trash, Data Maid
  - Built-in plugins & Agent底座: Memory Graph (`state` + `chat_state` + local IndexedDB cosine vectors), Card App, Workbench VFS **including lazy-loaded `just-bash/browser`** (same pure-JS shell engine used upstream by Luker!), same-window page actions
  - Full 16 upstream `locales/*.json` packs dynamically rebranded (`Luker` → `PureLuker`, URLs & identifiers preserved)
- **Genuine browser physical limits (HTTP `501` unless connected to Native Backend)**:
  - Multi-tab server WebSocket RPC listener (`/api/ai/ws-bridge`)
  - Server-side `git` extensions & Node.js server plugins (`/api/plugins/*`)
  - Server disk multi-tenant auth / scheduled backups (`/api/users/*`, `/api/sync/*`, `/api/backups/*`)
  - No-CORS HTML scraping search proxies & local media binaries (DDG HTML / `/api/search/*`, `/api/sd/*`, `/api/tts/*`, `/api/stt/*`, `/api/translate/*`, `/api/horde/*`, `/api/files/*`)
  - Desktop/APK WebView installing Chrome extensions (e.g. ASB)

## Development & Verification

```bash
npm ci
npm run fetch-upstream
npm run verify
```

`npm run verify` runs `tsc --noEmit`, actual-route contract scanning, `esbuild` build (including lazy `just-bash.browser.js`, all 16 i18n packs & Docs site), `vitest`, and headless Chromium subpath E2E verification.

## License

AGPL-3.0. See [LICENSE](./LICENSE). Upstream UI and assets are fetched at build time from [`funnycups/Luker`](https://github.com/funnycups/Luker) under AGPL-3.0.
