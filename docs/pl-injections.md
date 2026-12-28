# PureLuker 注入与补丁清单

本文档列出 **PureLuker (PL)** 在上游 [funnycups/Luker](https://github.com/funnycups/Luker) 之上注入或覆盖的全部运行时模块、API 拦截点与构建补丁，确保每一处改动都可审计、可追溯、可对齐上游更新。

## 1. 运行时网络与虚拟后端注入（`src/shim/entry.ts`）

| 注入点 | 作用说明 | 涉及文件 |
| --- | --- | --- |
| `globalThis.fetch` 拦截器 | 将前端 `/api/*` 与用户数据路由分流至纯前端虚拟后端（`pureluker-backend.js`）、远端后端或原生薄壳后端。 | `src/shim/entry.ts` |
| `/api/pureluker/capabilities` | 暴露 PureLuker 运行模式（`pure` / `remote` / `native`）、VFS 状态与宿主能力声明。 | `src/shim/entry.ts` |
| `/api/users/whats-new` 响应注入 | 在上游 Luker 更新公告弹窗中自动前置 **PureLuker** 专属注入摘要与本文档链接，不篡改上游原更新日志。 | `src/shim/entry.ts`, `src/shim/update-center-adapter.ts` |
| `crypto.randomUUID` 局域网兜底 | 在非 HTTPS 的局域网 HTTP 来源下补齐 `crypto.randomUUID`，防止上游与扩展报错。 | `src/shim/entry.ts` |
| `smart-fetch` CORS 代理适配 | 按需走 Cloudflare Worker / Node / Go / Python 代理与扩展 CORS 传输层。 | `src/shim/smart-fetch.ts` |

## 2. 更新中心与品牌注入

| 注入点 | 作用说明 | 涉及文件 |
| --- | --- | --- |
| 更新渠道注入（`pages-auto` / `local-fs`） | 向 Luker 更新中心与引导弹窗注入 `Pages 自动更新 (SW + Releases)` 与 `本地 FS / 离线锁定` 渠道。 | `src/shim/update-center-adapter.ts` |
| 声明式品牌链接重写 | 将 GitHub / Issues 等仓库链接重定向至 `jiozhaoyue/PureLuker`，保持文档与社区链接可配置。 | `src/shim/branding.ts`, `targets/luker.json` |

## 3. 存储、首启与多端薄壳注入

| 注入点 | 作用说明 | 涉及文件 |
| --- | --- | --- |
| IndexedDB + OPFS 虚拟文件系统 | 替代 Node `fs`，支持恢复点与大体积二进制媒体（头像/背景）原样存储。 | `src/runtime/vfs/index.ts`, `src/shim/opfs-storage.ts` |
| 首启默认禁用本地 SD 探测 | 仅在全新 `default-user/settings.json` 种子中把 `stable-diffusion` 加入 `disabledExtensions`，消除首次启动 `localhost:7860` 的 `ERR_CONNECTION_REFUSED`。 | `src/runtime/vfs/index.ts` |
| 浏览器插件加载器与宿主同步 | 支持免后端静态托管、单文件 HTML（`lite`/`full`）、PWA Service Worker、Tauri 2 桌面/移动薄壳与 Multi-WebView。 | `src/shim/host-sync.ts`, `src/shim/multi-webview.ts`, `src-tauri/src/lib.rs` |

## 自动同步契约快照（`contracts/architecture.json`）

<!-- AUTO-GENERATED:HOST_ANCHOR_CONTRACT:START -->
| 契约项 | 唯一真源声明 |
| :--- | :--- |
| 唯一 DOM 锚点 ID | `#pureluker_host_anchor`（全页上限 `1` 个） |
| 主挂载目标 | `#top-settings-holder`（降级：`fixed-bottom-right-pill`） |
| Shadow DOM 面板 ID | `#pureluker_host_control_center`（Tabs: `engine` / `backend` / `security` / `diagnostics`） |
| 豁免白名单 | declarative-brand-links (src/shim/branding.ts)；native-upstream-buttons (e.g. native export buttons) |
| 引擎列表 | `luker` (Luker, default) / `sillytavern` (SillyTavern) |
| 引擎配置分槽 | 共享 `/app/data`，分槽 `/app/.pureluker/engine-slots` |
<!-- AUTO-GENERATED:HOST_ANCHOR_CONTRACT:END -->
