<a name="readme-top"></a>

<div align="center">

# PureLuker

**English** | [简体中文](./README_cn.md)

[![GitHub Stars](https://img.shields.io/github/stars/jiozhaoyue/PureLuker.svg?style=flat)](https://github.com/jiozhaoyue/PureLuker/stargazers)
[![GitHub Forks](https://img.shields.io/github/forks/jiozhaoyue/PureLuker.svg?style=flat)](https://github.com/jiozhaoyue/PureLuker/forks)
[![GitHub Issues](https://img.shields.io/github/issues/jiozhaoyue/PureLuker.svg?style=flat)](https://github.com/jiozhaoyue/PureLuker/issues)
[![License](https://img.shields.io/github/license/jiozhaoyue/PureLuker.svg?style=flat)](./LICENSE)
[![Web App](https://img.shields.io/badge/web-PureLuker-orange?style=flat)](https://jiozhaoyue.github.io/PureLuker/)
[![Docs](https://img.shields.io/badge/docs-PureLuker-blue?style=flat)](https://jiozhaoyue.github.io/PureLuker/docs/)
[![Releases](https://img.shields.io/badge/download-Releases-3ddc84?style=flat)](https://github.com/jiozhaoyue/PureLuker/releases)

</div>

---

PureLuker runs [Luker](https://github.com/funnycups/Luker) directly in your browser with zero backend server.

- Open a URL or a single HTML file and start chatting — no Node.js install, no terminal, no server maintenance
- Full IndexedDB virtual filesystem keeps characters, chats, world info, presets, and third-party extensions locally on your device
- Native Luker UI and API connections work out of the box, with optional switch to a running Luker / SillyTavern backend in User Settings
- Available as a static Web/PWA, Single-File HTML, Docker image, and thin wrappers for Desktop, VS Code, Android, iOS, and HarmonyOS

### What is PureLuker

PureLuker is a pure-frontend runtime and multi-platform shell for [funnycups/Luker](https://github.com/funnycups/Luker). It compiles Luker's server logic into an in-browser runtime backed by IndexedDB and a Service Worker, so everything runs client-side without deploying a backend.

PureLuker stays **100% data-compatible** with both Luker and [SillyTavern](https://github.com/SillyTavern/SillyTavern). Character cards, world info, presets, chats, and snapshots move cleanly between PureLuker and native backends.

## Highlights

### Zero-Backend Web / PWA & Single-File HTML

Visit [jiozhaoyue.github.io/PureLuker](https://jiozhaoyue.github.io/PureLuker/) directly in any modern browser, install it as an offline-capable PWA, or download the standalone Single-File HTML from [Releases](https://github.com/jiozhaoyue/PureLuker/releases) for self-hosting on any static file server.

### Full Luker Compatibility

Keeps Luker's Workbench, Memory Graph, Multi-Agent Orchestrator, CardApp Studio, Preset Assistant, and native OpenAI-compatible API settings untouched. Third-party GitHub extensions install directly into the browser virtual filesystem.

### Flexible CORS & Native Backend Switch

When an upstream API or Git host blocks browser CORS, use the zero-retention, zero-disclosure [Cloudflare Worker stateless HTTPS/SSE relay](./proxy/cloudflare-worker/README.md) (no storage, no logs, empty-body errors, strict header allowlist, HTTPS-only upstream) or install the companion browser extension bridge. Need a full server? Switch to any running Luker or SillyTavern backend right from **User Settings → PureLuker Runtime & Data**.

### Local Snapshots & Same-Origin Host Sync

Export or import your entire IndexedDB workspace as a JSON snapshot anytime, or pull and push data with a same-origin Luker / SillyTavern host.

### Multi-Platform Thin Shells

Shipped as static Web/PWA, Docker static image (`ghcr.io/jiozhaoyue/pureluker`), Desktop (Tauri), VS Code extension, and mobile wrappers (Android / iOS / HarmonyOS). Note: third-party Chrome/Edge/Firefox browser extensions require running PureLuker in a real browser rather than an embedded WebView.

### Unified Shell, Multi-User Workspaces & Local Encryption

- **Unified Desktop & Mobile Shell (Tauri v2)** — Embedded pure-Rust HTTP/HTTPS server (`rustls` + persistent Root CA `/__pureluker_ca.crt` with auto-reissued leaf certs on LAN IP changes), automatic port probing, LAN `0.0.0.0` sharing, HTTP Basic Auth, IP whitelist, gated LAN CORS proxy (`/__pureluker_cors`), outbound endpoint allowlist guard, upstream HTTP/SOCKS5 proxy, WebView zoom & custom User-Agent, 200-entry access/error log drawer, desktop tray/autostart/window-state/portable mode (`portable.flag` / `--config-dir`), and Android native Foreground Service WakeLock.
- **Local Multi-User Workspaces & Safe Mode** — Toggle upstream `/login`, discreet login, and per-user `/app/data/<handle>/` isolation in **User Settings → PureLuker Runtime & Data**; Safe Mode (`--safe-mode`, `?safe_mode=1`, or 5 rapid launches in 180s) snapshots `settings.json` and disables 3rd-party extensions & custom CSS with 1-click restore.
- **Optional Local AES-GCM Vault** — Default-off envelope encryption (WebCrypto PBKDF2-SHA256 + 256-bit DEK + SHA-256 hashed IndexedDB keys) with instant passphrase re-wrap, idle auto-lock, and 100% transparent plaintext compatibility for extensions and standard snapshots once unlocked.


## Getting Started

- **Web App (Instant)** — Open [jiozhaoyue.github.io/PureLuker](https://jiozhaoyue.github.io/PureLuker/) in your browser.
- **Releases (Single-File HTML / Desktop / Mobile / Browser Extension)** — Download from [GitHub Releases](https://github.com/jiozhaoyue/PureLuker/releases).
- **Docker** — `docker compose up` using `docker-compose.yml` or pull `ghcr.io/jiozhaoyue/pureluker:latest`.
- **Build Locally** — `git clone https://github.com/jiozhaoyue/PureLuker.git && cd PureLuker && ./start.sh` (Windows: `Start.bat`).

## From Luker or SillyTavern?

Import your characters, world info, presets, and chats directly through Luker's native import flows or via **User Settings → PureLuker Runtime & Data → Import**. If you host PureLuker alongside an existing Luker/SillyTavern instance on the same origin, use **Pull Host / Push Host** to sync. **Back up your data before migrating.**

## Resources

- Web App: <https://jiozhaoyue.github.io/PureLuker/>
- Docs: <https://jiozhaoyue.github.io/PureLuker/docs/>
- Releases: <https://github.com/jiozhaoyue/PureLuker/releases>
- Packaging & Registries: [packaging/README.md](./packaging/README.md)
- Compatibility Matrix: [docs/CompatibilityMatrix.md](./docs/CompatibilityMatrix.md)
- Zero-Retention Stateless Relay (Cloudflare Worker): [proxy/cloudflare-worker/README.md](./proxy/cloudflare-worker/README.md)
- Release Guide: [RELEASING.md](./RELEASING.md)
- Upstream Luker: <https://github.com/funnycups/Luker>
- Based on SillyTavern: <https://github.com/SillyTavern/SillyTavern>

## Community & Feedback

- Bug reports and feature requests: [GitHub Issues](https://github.com/jiozhaoyue/PureLuker/issues)

## License and Credits

Licensed under **AGPL-3.0-only**. See [LICENSE](./LICENSE) and [THIRD_PARTY_NOTICES.txt](./THIRD_PARTY_NOTICES.txt) for details.

- Upstream runtime & UI by **[Luker](https://github.com/funnycups/Luker)**
- Built on **[SillyTavern](https://github.com/SillyTavern/SillyTavern)** by Cohee, RossAscends, Wolfsblvt, and contributors

- [PureLuker Injections & Patches Inventory](docs/pl-injections.en.md)

## Always-Stable Userscript URLs

- **Rolling Pre-release (`pre`)**: `https://github.com/jiozhaoyue/PureLuker/releases/download/pre/PureLuker.user.js`
- **Formal Release (`latest`)**: `https://github.com/jiozhaoyue/PureLuker/releases/latest/download/PureLuker.user.js`
- **Bilingual VitePress Docs**: `https://jiozhaoyue.github.io/PureLuker/docs/en/`
