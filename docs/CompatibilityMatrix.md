# PureLuker / PureTavern 双路并行分发产物与前后端兼容笛卡尔矩阵

PureLuker 仓库采用 **Luker（PureLuker / PL）与 SillyTavern（PureTavern / PT）双路并行、一等公民同等交付** 架构，全面覆盖零后端纯前端、单文件离线包、多平台薄壳、原生后端直连与 Headless API 后端场景。

## 1. PL × PT × 全载体形态笛卡尔矩阵（零空腔）

| 载体形态 | PL（`target=luker` / PureLuker） | PT（`target=sillytavern` / PureTavern） | 说明 |
| --- | --- | --- | --- |
| 在线 Web / PWA（GitHub Pages） | `https://jiozhaoyue.github.io/PureLuker/` | `https://jiozhaoyue.github.io/PureLuker/st/` | `dev-preview.yml` 同步部署双路径 |
| 静态 Web 压缩包 | `PureLuker-<ver>-web.zip` | `PureTavern-<ver>-web.zip` | 供 Nginx / CF Pages / 任意静态站自托管 |
| Single-File HTML（Lite） | `PureLuker-<ver>-singlefile-lite.html`（~12.4 MB，上限 18 MB） | `PureTavern-<ver>-singlefile-lite.html` | 剔除可选重型 lazy chunk |
| Single-File HTML（Full） | `PureLuker-<ver>-singlefile-full.html`（~29.3 MB，上限 70 MB） | `PureTavern-<ver>-singlefile-full.html` | 全量内嵌，面向严格气隙离线归档 |
| Desktop App（Linux x64 / arm64） | `PureLuker_*`（`.AppImage` / `.deb` / `.rpm`） | `PureTavern_*`（`.AppImage` / `.deb` / `.rpm`） | 已过滤 `linuxdeploy*.AppImage` 构建工具防泄漏 |
| Desktop App（macOS arm64 / x64） | `PureLuker_*`（`aarch64.dmg` / `x64.dmg`） | `PureTavern_*`（`aarch64.dmg` / `x64.dmg`） | 独立 `productName` 与 `identifier` |
| Desktop App（Windows x64 / arm64） | `PureLuker_*`（`-setup.exe` / `.msi`） | `PureTavern_*`（`-setup.exe` / `.msi`） | 独立安装器，支持并存安装 |
| Android App（Tauri APK） | `PureLuker-<ver>-android-arm64.apk` | `PureTavern-<ver>-android-arm64.apk` | 独立包名 `pureluker` / `puretavern`，可同机并存 |
| iOS App（未签名 IPA） | `PureLuker-<ver>-ios-unsigned.ipa` | `PureTavern-<ver>-ios-unsigned.ipa` | 独立 Bundle ID，AltStore / SideStore 自签 |
| HarmonyOS App（HAP / 包） | `PureLuker` 鸿蒙打包件 | 共享薄壳切换 URL 挂载 `/st/` 或独立前端包 | — |
| VS Code 扩展（`.vsix`） | `pureluker-<ver>.vsix` | 共享薄壳内置 | — |
| 浏览器扩展与油猴脚本 | MV3 `.zip` + `.user.js`（PL / PT 通用） | MV3 `.zip` + `.user.js`（PL / PT 通用） | 突破浏览器 CORS 限制，PL 与 PT 共享同一跨域桥 |
| Docker 静态镜像 | `ghcr.io/jiozhaoyue/pureluker` | 镜像内同源挂载 `/st/` | 非 Release 附件，推送至 GHCR |

## 2. 双路正式 Release 资产预算清单

`release.yml` 双路完整收敛后，单次正式发版包含：

- **PL 专属附件（13 个）**：`web.zip`、`singlefile-lite.html`、`singlefile-full.html`、Linux 3 件（x64 + arm64）、macOS 2 件、Windows 2 件（x64 + arm64）、Android APK、iOS IPA。
- **PT 专属附件（13 个）**：`PureTavern-*` 同口径全量镜像（`web.zip`、`singlefile-lite.html`、`singlefile-full.html`、Desktop 全平台、Android APK、iOS IPA）。
- **双路通用附件（5 个）**：HarmonyOS 包、VS Code `.vsix`、浏览器 MV3 扩展 `.zip`、油猴脚本 `.user.js`、`SHA256SUMS.txt`。
- **历史 `v0.1.0-rc.2` 已知缺口**（已在当前 `main` 流水线修复，待下次打 tag 发版补齐）：旧版缺少 PT 全部产物、缺少 PL 的 `lite`/`full` 双单文件 HTML / iOS IPA / HarmonyOS / VSIX / 浏览器扩展与油猴脚本，且多漏出 2 个 `linuxdeploy*.AppImage` 构建垃圾。

## 3. Single-File HTML 版本划分与后端连接能力

| HTML 形态 | 打开协议 | IndexedDB 持久化 | Service Worker（含第三方扩展 CSS/JS） | 连接原生 / Headless 后端 |
| --- | --- | --- | --- | --- |
| PL / PT Single-File Lite | `http(s)://` | 完整支持 | 完整支持（需 HTTPS 或 `localhost`） | 支持（需目标后端放行 CORS 或配 CORS 代理 / 浏览器扩展桥） |
| PL / PT Single-File Full | `http(s)://` | 完整支持 | 完整支持（需 HTTPS 或 `localhost`） | 支持（同上，且自带全量离线 chunk） |
| PL / PT Single-File Lite / Full | `file://` 直接双击 | 受限（浏览器隔离策略不一） | 不支持 | 基本受阻（`Origin: null` 被多数后端 CORS 拦截，除非代理显式放行 `null`） |

## 4. 前后端跨接兼容笛卡尔矩阵（含 Headless 后端）

> **关于 Headless（删去前端静态文件）的 ST / Luker 后端**：只删除 `public/index.html`、`public/script.js` 等纯前端静态文件、保留后端运行必需目录（`default/`、`config.yaml`、`data/`、`public/scripts/extensions/third-party/` 等）时，Node.js Express 服务仍可正常启动并响应全部 `/api/*` 接口，但浏览器直接访问根路径不再吐出前端页面——此时必须由 **PureLuker（对 Luker Headless）** 或 **PureTavern（对 ST Headless）** 作为纯前端挂载其 `/api/*`。

| 前端 / 壳体 | 无后端（纯前端 IndexedDB） | 连带前端的 Luker 后端 | 连 Headless Luker 后端（不吐前端） | 连带前端的 ST 后端 | 连 Headless ST 后端（不吐前端） |
| --- | --- | --- | --- | --- | --- |
| **PureLuker（Web / HTML / App）** | 原生满血 | 满血（转发 `/api/*` 或 WebView 直连，连后端应还原 Luker 原品牌） | **满血**（PL 自带完整 Luker 前端，直接挂载 `/api/*`） | 半残（基础可用，Luker 独有路由 404）；建议改用 PT 或 WebView 直连 ST 页面 | 半残（同左）；**应改用 PureTavern（PT）** |
| **PureTavern（Web / HTML / App）** | 原生满血（ST 完整纯前端） | 协议层基础兼容（ST `/api/*` 可通，不含 Luker 独有功能） | 协议层基础兼容（同左） | **原生满血**（转发 `/api/*` 或 WebView 直连） | **原生满血**（PT 自带完整 ST 前端，直接挂载 ST Headless `/api/*`） |
| **原版 Luker Full App** | 不适用（自带 Node 后端） | 原生满血（本地/远程可切） | 不可直接导航（无页面可吐） | WebView 可打开 ST 原生页，但 ST 不认 `window.Luker*` 桥 | 不可用（无前端可加载） |
| **原版 Luker Lite App** | 不支持（无后端无前端） | 原生满血（纯 WebView 直连 + 后台保活） | 不可用（Lite 不自带前端） | 可打开 ST 原生页，但无 ST 专属适配，原桥按钮不显示 | 不可用（Lite 不自带前端） |
| **ST 原生前端 / ST App** | 不适用 | 基础 `/api/*` 兼容；若为 WebView 壳直连 Luker URL 则满血加载 Luker 前端 | 基础 `/api/*` 兼容（无 Luker 独有功能） | 原生满血 | 若为自带 ST 前端则满血；若为纯 WebView 壳则不可用 |

## 5. 第三方扩展目录兼容规范

- **用户扩展**（默认，`global: false`）：写入 `/app/data/<user>/extensions/<ext>/`。
- **全局扩展**（`global: true`）：写入 `/app/public/scripts/extensions/third-party/<ext>/`。
- **PL / PT 共同保障**：Service Worker（`sw.js`）拦截 `/scripts/extensions/third-party/*` 时按序查找用户扩展目录、全局扩展目录及任意用户 handle 目录，并在扩展安装完成后强制 `await vfs.flush()`，确保装用户扩展或全局扩展均不报错。
