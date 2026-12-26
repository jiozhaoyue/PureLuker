# PureLuker

**English** | [简体中文](./README_cn.md)

> Pure frontend, backend-free static **Web/PWA, Full Single-File HTML, and thin multi-platform shell** (Desktop Tauri / VS Code / Android / iOS / HarmonyOS NEXT) for [`funnycups/Luker`](https://github.com/funnycups/Luker). Zero upstream source and zero `dist/` artifacts in git; AGPL-3.0-only.
>
> **纯前端、免后端**的 [`funnycups/Luker`](https://github.com/funnycups/Luker) 静态 Web/PWA、全量单体 HTML 与全平台薄壳（桌面 Tauri / VS Code / Android / iOS / 鸿蒙 HarmonyOS NEXT）。仓库零上游源码、零 `dist/` 产物，AGPL-3.0-only。

> **Important (浏览器扩展 Users)**
> To use **[browser extensions](https://github.com/jiozhaoyue/browser extensions)** or other Chrome/Edge extensions, you **must run PureLuker in a real browser** (local static server, Docker static edition, Single-File HTML over HTTP, GitHub Pages, or Cloudflare Pages). Desktop/mobile WebViews cannot load browser extensions.

- **Web App (PureLuker)**: https://jiozhaoyue.github.io/PureLuker/
- **Docs Site**: https://jiozhaoyue.github.io/PureLuker/docs/ ([中文文档站](https://jiozhaoyue.github.io/PureLuker/docs/index_cn.html))
- **Releases (Stable / Prerelease)**: https://github.com/jiozhaoyue/PureLuker/releases
- **Docker Images**: `ghcr.io/jiozhaoyue/pureluker` (`:latest`, `:rc`/`:beta`/`:alpha`, `:dev`)
- **Release Rules**: [RELEASING.md](./RELEASING.md) | [RELEASING_cn.md](./RELEASING_cn.md)
- **Community Packaging**: [packaging/README.md](./packaging/README.md) (npm / Open VSX / VS Code Marketplace / AUR / Homebrew / Scoop / WinGet / AltStore / Obtainium)
- **Host Contract**: [docs/FrontendHostContract.md](./docs/FrontendHostContract.md)
- **Roadmap / Plan**: [PLAN.md](./PLAN.md)

## Quick Start

### Linux / macOS
```bash
git clone https://github.com/jiozhaoyue/PureLuker.git
cd PureLuker
./start.sh               # Install deps, fetch upstream Luker, build & serve http://127.0.0.1:8080/
./UpdateAndStart.sh      # Pull latest + rebuild + start
```

### Windows
```bat
Start.bat
UpdateAndStart.bat
```

### Full Single-File HTML (Dynamic CI Pack, Zero Stripping)
```bash
npm run build
npm run build:singlefile # Outputs dist/PureLuker-<ver>-singlefile.html (all dist/web assets embedded via gzip VFS)
```
Deploy that single `.html` file on any HTTP/HTTPS server (Nginx, Caddy, GitHub Pages, Cloudflare Pages). Built-in extensions, CORS third-party frontend JS extensions, and browser extensions (like ASB) all work over HTTP.

### Stateless CORS Proxy (`proxy/`)
For API endpoints that block browser CORS, run the zero-dependency Node.js or single-file Go forwarder in [`proxy/`](./proxy/):
```bash
PURELUKER_PROXY_KEY="your-secret" node proxy/node/server.mjs
# or
PURELUKER_PROXY_KEY="your-secret" go run proxy/go/main.go
```

## Four Standard Transport Modes
1. **Frontend Direct (default)**: Local IndexedDB storage + standard `/v1/chat/completions` CORS fetch.
2. **Remote Proxy (`PT/PL v1`)**: Stateless HTTP/SSE forwarder (`GET /v1/health`, `POST /v1/proxy`) with access key.
3. **Native Backend (`ST / Luker`)**: Direct `/api/*` passthrough to an existing SillyTavern/Luker server.
4. **Same-Origin Host Parasitic (`host`)**: Inject `pure-shim.js` on an existing host with zero-intercept passthrough and one-click `host-sync`.

## Artifact Integrity & Provenance Verification
Every GitHub Release ships `SHA256SUMS.txt` and GitHub SLSA Build Provenance Attestations (`actions/attest-build-provenance@v2`):

```bash
sha256sum -c SHA256SUMS.txt --ignore-missing
gh attestation verify PureLuker-<ver>-web.zip --repo jiozhaoyue/PureLuker
gh attestation verify PureLuker-<ver>-singlefile.html --repo jiozhaoyue/PureLuker
```

## License
`AGPL-3.0-only` (matching upstream `funnycups/Luker`). Full unmodified GNU AGPLv3 text is in [LICENSE](./LICENSE); attribution, upstream locks, and corresponding source offer are in [THIRD_PARTY_NOTICES.txt](./THIRD_PARTY_NOTICES.txt).
