# PureLuker / PureTavern 全景兼容与分发矩阵

PureLuker 仓库采用 **PureLuker（PL，`target=luker`，上游 `funnycups/Luker`）** 与 **PureTavern（PT，`target=sillytavern`，上游 `SillyTavern/SillyTavern`）** 双路并行交付架构，面向零后端纯前端、单文件离线包、多平台薄壳、容器自托管与 Headless API 后端场景。

---

## 1. 载体形态 × 分发渠道 × 能力 × 跨域（CORS）全景二维矩阵

| 载体形态 | 分发渠道 | PL（PureLuker） / PT（PureTavern）交付 | 持久化与 Service Worker | 跨域（CORS）能力 | 第三方 ST/Luker 扩展 & 浏览器扩展 | 离线与后台保活 | 校验与更新 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **在线 Web / PWA** | GitHub Pages、Vercel、Netlify、Cloudflare Pages | 同域双路径：`/`（PL）与 `/st/`（PT），独立 IndexedDB 共存 | IndexedDB 完整支持；HTTPS 下 SW 完整拦截 | 受浏览器同源策略限制：直连需目标放行 CORS，否则走无状态代理桥或浏览器扩展桥 | 支持纯前端 ST/Luker 扩展；**真实浏览器完整支持 Chrome/Edge/Firefox 扩展与油猴脚本** | PWA 支持缓存离线启动；桌面浏览器关睡眠标签可驻留，移动端切后台易被挂起 | 随静态托管自动更新；可查 `build-meta.json` |
| **静态 Web 压缩包（自托管）** | GitHub Releases（`*-web.zip`）、Scoop Bucket | `PureLuker-<ver>-web.zip` / `PureTavern-<ver>-web.zip` | 经 `http(s)://`（HTTPS 或 `localhost`）完整支持 IndexedDB 与 SW | 同在线 Web；若与反代/后端同源部署可直接零 CORS 转发 | 支持纯前端 ST/Luker 扩展；真实浏览器完整支持浏览器扩展与脚本 | 局域网 / 本机完全离线可用；保活边界同浏览器 | `SHA256SUMS.txt` + SLSA 溯源；Scoop 支持 `checkver` 自动校验 |
| **CLI 一键启动（Node.js）** | npm（`@jiozhaoyue/pureluker`）、Clone 源码（`start.sh` / `Start.bat`） | `npx @jiozhaoyue/pureluker` 启动本地静态服；源码可按 `--target=luker\|sillytavern` 切换 | 本机 `localhost` 完整支持 IndexedDB 与 SW | **内置可选本地无状态 CORS 代理**，一键绕过浏览器 CORS 限制并透传 SSE | 支持纯前端 ST/Luker 扩展；通过系统浏览器打开，完整支持浏览器扩展 | 本机启动后完全离线可用；桌面浏览器保活友好 | npm `--provenance` 溯源 + 包管理器升级；源码 `UpdateAndStart` 更新 |
| **Docker 静态镜像** | GHCR（`ghcr.io/jiozhaoyue/pureluker`）、Docker Compose | 单镜像多架构（`amd64` / `arm64`）同时挂载 `/`（PL）与 `/st/`（PT） | 经 `http(s)://` 完整支持 IndexedDB 与 SW | `docker compose --profile proxy` 可同步拉起同源无状态 CORS 代理 | 支持纯前端 ST/Luker 扩展；通过真实浏览器访问，完整支持浏览器扩展 | 局域网/服务器自托管完全离线可用；保活边界同浏览器 | OCI Digest 钉死（`@sha256:...`）；按 `:latest` / `:rc` / `:dev` 标签更新 |
| **Single-File HTML（Lite / Full）** | GitHub Releases（`*-singlefile-{lite,full}.html`） | PL / PT 均提供 **Lite**（裁剪重型 lazy chunk，≤ 18 MB）与 **Full**（全量内嵌，≤ 70 MB） | `http(s)://` 下完整支持；`file://` 直接双击时 IndexedDB 受限且**无 SW** | `http(s)://` 同在线 Web；`file://` 下 `Origin: null`，跨域请求基本受阻（除非代理显式放行 `null`） | `http(s)://` 下完整支持；`file://` 无 SW 拦截，扩展加载受限 | **Full 版面向严格气隙离线归档**，单文件零外部依赖 | `SHA256SUMS.txt` + SLSA 溯源；手动替换单文件升级 |
| **Desktop 客户端（Linux / macOS / Windows × 6）** | GitHub Releases（`.AppImage`/`.deb`/`.rpm`/`.dmg`/`-setup.exe`/`.msi`）、AUR（`pureluker-bin`）、Homebrew Cask、WinGet | 独立包名与 `identifier`（`pureluker` / `puretavern`），PL 与 PT 支持**同机并存安装** | WebView 内置持久化存储与本地协议，不依赖外部 HTTP 服务 | **内置 Tauri 2 Rust 原生 HTTP 桥，原生突破 CORS 限制**并支持 SSE 流式透传 | 支持纯前端 ST/Luker 扩展；**系统 WebView 无法安装 Chrome/Edge 浏览器扩展** | 离线启动可用；独立桌面进程不易被浏览器休眠标签冻结 | `SHA256SUMS.txt` + SLSA 溯源；AUR / Homebrew / WinGet 跟随发版更新 |
| **Android 客户端（Tauri APK）** | GitHub Releases（`*-android-arm64.apk`）、Obtainium | 独立包名 `pureluker` / `puretavern`，支持**同机并存** | 应用私有存储持久化，免浏览器清缓存误删 | **内置 Tauri 2 Rust 原生 HTTP 桥，原生突破 CORS 限制** | 支持纯前端 ST/Luker 扩展；WebView 无法加载第三方浏览器扩展 | 离线启动可用；长时间锁屏/切后台仍受系统省电策略限制 | `SHA256SUMS.txt` + SLSA 溯源；Obtainium 自动追踪新版本 APK |
| **iOS 客户端（未签名 IPA）** | GitHub Releases（`*-ios-unsigned.ipa`）、AltStore / SideStore 源 | 独立 Bundle ID，PL 与 PT 支持**同机并存** | 应用沙箱持久化存储 | **内置 Tauri 2 Rust 原生 HTTP 桥，原生突破 CORS 限制** | 支持纯前端 ST/Luker 扩展；iOS 强制 WKWebView，无浏览器扩展 | 离线启动可用；切后台数秒至数十秒后系统会挂起进程 | AltStore / SideStore 源追踪更新；`SHA256SUMS.txt` 校验 |
| **HarmonyOS 客户端** | GitHub Releases（鸿蒙打包件 / 源码归档） | 独立薄壳或通过 URL 切换挂载 `/` 与 `/st/` | 应用沙箱 WebView 存储 | 依薄壳桥接策略转发或直连允许 CORS 的目标 | 支持纯前端 ST/Luker 扩展；WebView 无法加载浏览器扩展 | 离线静态资源可用；后台策略受系统管控 | `SHA256SUMS.txt` + SLSA 溯源 |
| **VS Code 扩展（`.vsix`）** | GitHub Releases（`*.vsix`）、Open VSX、VS Code Marketplace | 扩展内置 WebView 面板，PL / PT 共用跨端桥与目标切换 | 扩展宿主持久化存储 | 经扩展宿主 Node.js 代理层转发请求，**不受浏览器 CORS 限制** | 支持纯前端 ST/Luker 扩展；不支持浏览器插件 | 随 IDE 本地离线启动；跟随 VS Code 进程驻留 | Open VSX / VS Code Marketplace 自动更新，或手动安装 `.vsix` |
| **浏览器扩展 & 油猴脚本** | GitHub Releases（Chromium / Firefox MV3 `.zip`、`.user.js`） | **PL 与 PT 通用**，为网页端提供统一跨域传输桥 | 本身不存业务数据，仅作为网页端传输桥 | **核心职责即突破浏览器 CORS 限制**：以扩展权限 / `GM_xmlhttpRequest` 代理目标 API 与后端请求 | 专为真实浏览器中的 Web / PWA / 自托管版服务，与页面零耦合 | 跟随浏览器常驻运行 | GitHub Releases 下载更新或脚本管理器按 URL 追踪更新 |

---

## 2. 跨域（CORS）方案与三种运行模式对照

| 方案 / 模式 | 适用载体 | 能否突破 CORS | SSE 流式支持 | 典型场景 |
| --- | --- | --- | --- | --- |
| **1. 纯前端直连（默认）** | 全载体（Web / PWA / Single-File / App） | 依赖目标 API 放行 CORS（如官方 Gemini OpenAI 兼容端点） | 完整支持 | 直连官方支持 CORS 的模型 API 或已配 CORS 的本地网关 |
| **2. 远程 / 本地无状态代理（PT/PL v1）** | Web / PWA / CLI / Docker / Single-File | **是**（`GET /v1/health` + `POST /v1/proxy`） | 完整透传 | 访问未放行 CORS 的第三方 API 或私有内网模型接口 |
| **3. 浏览器扩展 / 油猴跨域桥** | 真实浏览器（Web / PWA / 自托管 / Single-File） | **是**（MV3 扩展或 `GM_xmlhttpRequest`） | 完整透传 | 无需部署额外代理服务器，在浏览器内直接绕过 CORS |
| **4. Tauri / IDE 原生 HTTP 桥** | Desktop / Android / iOS / VS Code 扩展 | **是**（Rust / Node 原生层直发请求） | 完整透传 | 客户端开箱即用，零代理配置直连任意 HTTP/HTTPS 端点 |
| **5. 原生 / Headless 后端直连** | 全载体（填入后端 URL 与可选 Bearer Token） | 需目标后端放行 CORS，或配合代理/扩展桥/Tauri 原生桥 | 完整透传 | 复用完整宿主机能力（Git 扩展安装、服务器端插件、远程持久存储） |

---

## 3. 前后端跨接兼容矩阵（含 Headless ST / Luker 后端）

> **关于 Headless（移除前端静态文件）的 ST / Luker 后端**：仅移除 `public/index.html`、`public/script.js` 等纯前端静态文件、保留后端运行必需目录（`default/`、`config.yaml`、`data/`、`public/scripts/extensions/third-party/` 等）时，Node.js Express 服务仍可正常启动并响应全部 `/api/*` 接口，但浏览器直接访问根路径不再返回前端页面——此时可由 **PureLuker（对接 Luker Headless）** 或 **PureTavern（对接 ST Headless）** 作为纯前端直接挂载其 `/api/*`。

| 前端 / 壳体 | 无后端（纯前端 IndexedDB） | 带前端的 Luker 后端 | Headless Luker 后端（不吐前端） | 带前端的 ST 后端 | Headless ST 后端（不吐前端） |
| --- | --- | --- | --- | --- | --- |
| **PureLuker（Web / HTML / App）** | **原生满血** | **满血**（转发 `/api/*` 或 WebView 直连） | **满血**（PL 自带完整 Luker 前端，直接挂载 `/api/*`） | 部分兼容（Luker 独有路由 404）；建议改用 PT | 部分兼容（同左）；**应改用 PureTavern（PT）** |
| **PureTavern（Web / HTML / App）** | **原生满血**（ST 完整纯前端） | 协议层基础兼容（ST `/api/*` 可通，不含 Luker 独有功能） | 协议层基础兼容（同左） | **原生满血**（转发 `/api/*` 或 WebView 直连） | **原生满血**（PT 自带完整 ST 前端，直接挂载 ST Headless `/api/*`） |
| **原版 Luker Full App** | 不适用（自带 Node 后端） | 原生满血（本地/远程可切） | 不可直接导航（无页面可加载） | WebView 可打开 ST 原生页，无 Luker 专属桥 | 不可用（无前端页面可加载） |
| **原版 Luker Lite App** | 不支持（无后端无前端） | 原生满血（纯 WebView 直连） | 不可用（Lite 不自带前端） | 可打开 ST 原生页，无 ST 专属适配 | 不可用（Lite 不自带前端） |
| **ST 原生前端 / ST App** | 不适用 | 基础 `/api/*` 兼容；WebView 壳直连 Luker URL 时加载 Luker 前端 | 基础 `/api/*` 兼容（无 Luker 独有功能） | 原生满血 | 自带 ST 前端则满血；纯 WebView 壳不可用 |

---

## 4. Single-File HTML 版本划分与打开协议边界

| HTML 形态 | 打开协议 | IndexedDB 持久化 | Service Worker（含第三方扩展 CSS/JS） | 跨域（CORS）与连接后端 |
| --- | --- | --- | --- | --- |
| **PL / PT Single-File Lite**（≤ 18 MB） | `http(s)://`（含 `localhost`） | 完整支持 | 完整支持（需 HTTPS 或 `localhost`） | 完整支持（目标放行 CORS 或配代理/扩展桥） |
| **PL / PT Single-File Full**（≤ 70 MB） | `http(s)://`（含 `localhost`） | 完整支持 | 完整支持（需 HTTPS 或 `localhost`） | 完整支持，且自带全量离线 chunk |
| **PL / PT Single-File Lite / Full** | `file://` 直接双击 | 受限（浏览器隔离策略不一） | 不支持 | 受阻（`Origin: null` 会被多数后端 CORS 拦截，除非代理显式放行 `null`） |

---

## 5. 第三方扩展目录兼容规范

- **用户扩展**（默认，`global: false`）：写入 `/app/data/<user>/extensions/<ext>/`。
- **全局扩展**（`global: true`）：写入 `/app/public/scripts/extensions/third-party/<ext>/`。
- **PL / PT 共同保障**：Service Worker（`sw.js`）拦截 `/scripts/extensions/third-party/*` 时按序查找用户扩展目录、全局扩展目录及任意用户 handle 目录，并在扩展安装完成后强制 `await vfs.flush()`，确保用户扩展与全局扩展均可正常加载。

---

## 6. 零留存无状态中转网关（Cloudflare Workers）与隐私/加密边界

当纯前端载体（Web / PWA / Single-File HTML / 受限 WebView / Mini App）遇到未放行 CORS 的上游接口时，可使用仓库内置的通用无状态中转网关 `proxy/cloudflare-worker/`（详见 [中文文档](../proxy/cloudflare-worker/README_cn.md) / [English](../proxy/cloudflare-worker/README.md)）：

| 维度 | 实现口径 |
| --- | --- |
| **零留存（不保存任何数据）** | 不绑定 KV / D1 / R2 / Durable Objects / Cache API；`observability.enabled = false`、`logpush = false`、零 `console.*`、`cf.cacheTtl = 0`、`Cache-Control: no-store`，纯内存流式透传用完即焚 |
| **零后端信息暴露** | `GET /v1/health` 返回 `204` 空体；所有异常统一返回零字节空体状态码；响应头仅放行 `content-type` / `retry-after` 白名单；转发前剥离 `cf-*` / `x-forwarded-*` / `x-real-ip` / `cookie` / `origin` / `referer` |
| **双段加密与物理边界** | 客户端 ↔ Worker（TLS 1.3）且 Worker ↔ 上游强制 `https://`；自有同步数据可客户端 `AES-256-GCM` 真端到端加密；第三方 LLM API 因协议要求在内存瞬时拆封转发，若需零第三方内存过手请用桌面端/浏览器扩展直连或自托管至个人 Cloudflare 账号 |
| **安全护栏与自托管** | 内置 SSRF 内网/元数据拦截、`10 MiB` 请求体上限、`120 s` 超时、`redirect: "manual"`；默认 Fail-Closed，支持 `PROXY_KEY`、通用 `JWT_JWKS_URL`、`ALLOWED_HOSTS`、`ALLOWED_ORIGIN` 与秒级回滚 |

## 自动同步契约快照（`contracts/architecture.json`）

<!-- AUTO-GENERATED:DISTRIBUTION_MATRIX:START -->
| 分发形态 | 双核热切换 | 接任意后端 | 持久化可靠性 | 状态 |
| :--- | :--- | :--- | :--- | :--- |
| **Web / PWA** | SW lazy-load + `/__engine/<id>/` no-SW fallback | 支持 | Reliable (HTTPS / localhost) | `active` |
| **Tauri Desktop / Mobile** | Rust shell_server memory manifest (<300ms) | 支持 | Reliable | `active` |
| **Browser Extension (Full MV3)** | Same-origin unified bundle | 支持 | Reliable (chrome-extension://) | `active` |
| **Single-File HTML** | Dual-engine archive reload switch (optional --engine single-core) | 支持 | Unreliable on file:// (emergency/remote use) | `active` |
| **CLI / Docker** | Unified dist/unified + in-place ./data mount & enable/disable | 支持 | Reliable (localhost / disk) | `active` |
| **Userscript (.user.js)** | Retired | — | N/A | `retired` |
<!-- AUTO-GENERATED:DISTRIBUTION_MATRIX:END -->
