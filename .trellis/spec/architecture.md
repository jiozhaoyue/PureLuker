# PureLuker 架构与中心主旨（Spec）

> **定位**：面向 `funnycups/Luker` 与 `SillyTavern/SillyTavern` 的**纯胶水、少代码、CI 自动同步、无后端 Web/PWA 运行时与寄生切换层**。

## 一、四大中心主旨（不可妥协）

1. **少代码、纯胶水与 CI 驱动**
   - 仓内**零上游源码**、**零构建产物（`dist/`）**、**零魔改分叉**。
   - 只维护一份通用的 `src/shim/`（Hono 虚拟路由 + `IndexedDB` + `fetch`/`XHR`/`WebSocket` 拦截器 + 传输状态机 + 寄生切换层）。
   - 多上游版本锁定、构建、契约对账、真 Chromium E2E、发布与 Pages/Docker 部署全部由声明式 `targets/*.json` + GitHub Actions 矩阵自动完成。

2. **全兼容与零私有协议**
   - 不自造私有桥接全局变量或专有 RPC 协议；对外仅保留原生标准接口：
     - `frontend`：浏览器 `IndexedDB` + 标准 OpenAI-compatible `/v1/chat/completions` CORS 直连
     - `remote`：兼容 `pure-tavern-generation-proxy` / `pure-luker-generation-proxy` v1（`GET /v1/health`, `POST /v1/proxy`）
     - `native`：直连外部运行中的 Luker / SillyTavern 后端
     - `host`（寄生旁路）：同源寄生在运行中的 Luker / SillyTavern 时，零拦截原样放行 `fetch`/`XHR`/`WebSocket`
   - 兼容上游多端（`Luker`、`SillyTavern`）时通过 `targets/*.json` 参数化品牌词、数据库名、上游仓库与清单路径，**不拆第二套源码**。

3. **贴近 Web 技术栈与浏览器的物理极限**
   - **能纯前端化的尽量纯前端化**：角色卡/聊天/群聊/世界书/预设/主题/快速回复/设置/密钥/头像/资源、状态表、本地余弦向量库、VFS 以及懒加载上游同款纯 JS 沙盒引擎 `just-bash/browser`。
   - **诚实标注真实浏览器物理边界**：服务端 `git` 扩展、Node.js 插件、多租户磁盘认证与定时备份、跨设备 WebSocket 监听、无 CORS 网页抓取代理、以及 WebView（Tauri/APK）安装 Chrome 扩展（如 ASB）等明确归为 `backend_required (501)` 或指向 `native` / `host` 模式，**不写假绿占位欺骗用户**。

4. **寄生切换与存储物理隔离**
   - 单文件 `pureluker-shim.js` / `pure-shim.js` 可通过反代 `sub_filter`、`public/` 单行 `<script>` 或油猴 `@run-at document-start` 注入同源 Luker / SillyTavern。
   - **切换契约**：`localStorage` 标志位（`pureluker.host_mode = 'pure' | 'host'`）+ `location.reload()`，并提供 URL 逃生门 `?pureluker=host|pure`。
   - **可选块自动解析**：`just-bash.browser.js` 的 URL 自动从 `document.currentScript.src` 的目录 URL 推导（亦可用 `globalThis.__PURELUKER_JUST_BASH_URL__` 覆盖）；缺失时优雅返回 HTTP `501` 说明，不抛晦涩模块加载异常。
   - **存储边界**：`pure` 模式使用浏览器 `IndexedDB`（按目标隔离为 `pureluker_v1` / `puretavern_v1`），`host` 模式使用宿主后端磁盘 `data/`，默认物理隔离互不污染；跨端迁移与备份优先对齐既有 `ST-pack-transfer` 数据包格式，不在本仓重复实现重型转换工作台。

## 二、多目标矩阵契约

| 目标 ID | 上游仓库 | 分支 | 品牌替换 | IndexedDB 库名 | 构建输出 | 契约清单 |
| --- | --- | --- | --- | --- | --- | --- |
| `luker` | `funnycups/Luker` | `release` | `Luker` → `PureLuker` | `pureluker_v1` | `dist/web/` | `shim/route-manifest.json` |
| `sillytavern` | `SillyTavern/SillyTavern` | `release` | `SillyTavern` → `PureTavern` | `puretavern_v1` | `dist/sillytavern/` | `shim/route-manifest.sillytavern.json` |

## 三、已确认架构决策（2026-12-25）

- **数据导入导出与跨端同步（整仓职责边界）**：已实现 [host-sync.ts](../../src/shim/host-sync.ts) 并挂载于 `window.__PURELUKER_HOST__.sync`（`host`/`pure` 双态均可调用原生未劫持 `fetch`）：PureLuker 自身提供 `exportSnapshot()` / `importSnapshot()` 全量快照导入导出（供离线备份与恢复点）以及 `pullFromHost()` / `pushToHost()` 同源宿主双向同步（自动探测 Luker / SillyTavern 并带 CSRF）；**四端格式互转、分卷、脱敏与 S3/WebDAV 云备份等重型转换能力不重复自研，直接复用既有 `ST-pack-transfer`**。
- **发布布局**：维持单仓 GitHub Pages 布局，主路径 `/` 部署 `PureLuker`，`/st/` 部署自动化版 `PureTavern`（SillyTavern），根目录暴露通用寄生单文件 `pure-shim.js`。
- **锁文件策略**：`luker` 沿用 `upstream.lock.json` 兼容既有工作流，`sillytavern` 使用独立锁 `targets/sillytavern.lock.json`。
- **开源替代与硬门禁（2026-12-25）**：
  - PNG 角色卡编解码采用 `png-chunks-extract` / `png-chunks-encode` / `png-chunk-text`，RFC 6902 JSON Patch 采用 `fast-json-patch`，禁手写 CRC32 或 JSON Pointer 解析器。
  - OPFS 恢复点与大二进制媒体（≥ 256 KB）完整闭环读写列删（`src/shim/opfs-storage.ts` + `/api/users/recovery-points*`），头像与背景默认存原始二进制 `Uint8Array` / OPFS 指针，兼容读取存量 base64 记录。
  - 构建阶段以 `sounds/silence.mp3`（2.6 KB）替代上游 `sounds/silent-keepalive.m4a`（14.5 MB）；默认单文件 HTML（Lite）排除可选重型懒加载块（保留 `--full` 标志）。
  - 由 `scripts/check-glue-budget.mjs` 强制拦截体积超限、零调用死导出、手写造轮子特征及单文件可选重型块静默内嵌。
