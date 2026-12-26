# Frontend Host Contract（PureLuker）

> 目的：显式约定 PureLuker 前端壳层、浏览器内上游运行时与原生薄壳（Tauri 2 / HarmonyOS）对外可观察的契约，防止重构或同步上游时误伤第三方扩展、静态部署、单文件离线包或跨端传输桥接。
> 范围：仅描述壳层边界与公开 ABI，不复述上游 `Luker` / `SillyTavern` 自身业务逻辑。

---

## 1. 稳定性分级

1. **Public Contract（对外承诺）**
   - 被第三方扩展、跨端工具或宿主页面直接依赖。破坏性变更须同步更新本文件与对应 E2E / 门禁。
2. **Project Contract（仓内约定）**
   - `pureluker-shim.js`、`pureluker-backend.js`、单文件引导器、Service Worker 与构建脚本之间的协作契约。
3. **Internal（实现细节）**
   - 允许在不改变 Public / Project 可观察行为前提下自由重构。

---

## 2. 启动链路与产物边界（Project）

1. `dist/web/index.html` 在 `<head>` 最前同步注入 `<script src="./pureluker-shim.js"></script>`（≤ 250 KB）。
2. `pureluker-shim.js` 同步安装：
   - 非安全 HTTP 局域网源缺少 `crypto.randomUUID` 时的安全 polyfill；
   - `fetch` / `XMLHttpRequest` / `WebSocket` 传输拦截器（保留 `rawNativeFetch` 避免与第三方扩展猴补丁递归重入）；
   - `window.__HOST_BRIDGE__.webview`（默认关闭、零常驻内存）与传输模式控制器；
   - 并行触发 `pureluker-backend.js`（真实上游 Express 后端浏览器运行时）冷启动。
3. 上游前端资源经双阶段打包（Luker 目标：Webpack + Rollup WASM + Terser）输出至 `_assets/`：
   - `index.html` 中的 `<script type="importmap">` 精确映射至 `./_assets/f/<hash>/...` 以支持强缓存；
   - **保留原位 thin facade（如 `scripts/**/*.js`、`lib.js`、`script.js`）**：单文件约 400 B，仅作 `export { ... } from './_assets/...'` 转发，用于兼容未经过 `importmap` 改写的第三方社区扩展相对路径导入；
   - 零引用的开发期/遗留文件（`global.d.ts`、`jsconfig.json`、`lib-bundle-*.js`、`*.d.ts`、`.gitkeep`、`st.ico`、`st-launcher.ico`）与旧格式 `webfonts/NotoSans/*.woff` 已在 `scripts/build/upstream-assets.mjs` 裁剪，并由 `scripts/check-glue-budget.mjs` 防止回流。

---

## 3. 公开全局符号（Public）

### 3.1 壳层与运行时入口

- `window.__PURELUKER_SHIM__`：
  - `version` / `targetId` / `dbName` / `basePath` / `assetBase` / `justBashUrl`
  - `host`：`{ mode: 'pure' | 'host', assetBase, justBashUrl, tiktokenUrl, switchTo(next), toggle() }`
  - `sync`：基于 VFS 的同步辅助接口
  - `getBackend() -> Promise<{ handleRequest, vfs, flush, targetId }>`
  - `transportState` / `remoteClient` / `nativeClient`
- `window.__PURELUKER_BACKEND__`：`{ getBackend }`
- `window.__PURELUKER_TRANSPORT__`：`{ state, remote, native }`
- `window.__PURELUKER_DETECT_CORS__()`：探测当前活跃 CORS 传输通路
- `window.__PL_SINGLEFILE_READY__ : boolean`（单文件 HTML 专用）：内置 gzip VFS 解压、DOM Hydration 与脚本顺序执行完毕后置为 `true`。

### 3.2 上游打包与兼容全局

- `window.__LUKER_ASSET_BASE__ : string`（子路径便携模式下为空字符串）
- `window.__LUKER_EXT_BUNDLES__ : Record<string, string>`（内置扩展扁平 chunk 的绝对 URL 映射，基于 `document.baseURI` 解析）
- `window._ : lodash`（兼容将 lodash 声明为 external `_` 的第三方社区扩展）

### 3.3 中立宿主桥接与 Multi-WebView 原语

- `window.__HOST_BRIDGE__`（中立契约，零兄弟仓名耦合）
- `window.__HOST_BRIDGE__.webview`（实现见 `src/shim/multi-webview.ts`）：
  - `version: '1.0.0'`
  - `isEnabled()` / `setEnabled(next)` / `isSupported()`
  - `open(id, url, opts?)` / `show(id)` / `hide(id)` / `close(id)`
  - `injectScript(id, code)` / `postMessage(id, payload)` / `onMessage(id, handler) -> unsubscribe`
  - 约束：`id` 仅允许 `^[a-zA-Z0-9_-]{1,64}$`，`url` 仅允许 `http://` / `https://`；关闭时立即回收全部已打开子 WebView 并退订事件。

---

## 4. 三种传输模式与逃生开关（Public）

| 模式 | 行为 |
| :--- | :--- |
| `frontend`（默认） | 浏览器 IndexedDB VFS 运行上游 Express 后端；大模型请求直连 CORS 兼容 API（OpenAI 兼容等） |
| `remote` | 通过 `PT/PL v1` 远程无状态代理转发（`GET /v1/health`、`POST /v1/proxy`） |
| `native` | 透传连接外部运行中的 Luker / SillyTavern 原生后端 |

宿主模式逃生优先级：URL `?pureluker=host|pure` > `localStorage['pureluker.host_mode']` > 默认 `'pure'`。

---

## 5. 原生薄壳命令 ABI（Tauri 2，`src-tauri/src/lib.rs`）

由 `scripts/check-rust-boundaries.mjs` 强制校验依赖禁区、版本号对齐及命令 ↔ 权限双向一致。

| 命令 | 权限 | 用途 |
| :--- | :--- | :--- |
| `pureluker_http_forward` | `default` | 通用 HTTP 转发（零提供商业务逻辑） |
| `pureluker_sse_forward` | `default` | 通用 SSE 流式转发（通过 `pureluker://stream` 事件回传 UTF-8 切片） |
| `host_wv_open` / `show` / `hide` / `close` | `default` | 通用子 WebView 窗口生命周期管理 |
| `host_wv_inject_script` / `post_message` | `default` | 主窗口向子 WebView 注入脚本 / 派发 `host-webview-message` |
| `host_wv_emit_host` | `default` + `multi-webview-emit-only` | 子 WebView **唯一获授权**回传消息给主窗口的通道（`pureluker://wv-message`） |

移动端（Android / iOS）编译目标通过 `#[cfg(not(mobile))]` 排除桌面专属窗口尺寸设定。

---

## 6. 运行环境与诚实能力边界

| 形态 | Service Worker | 第三方扩展 VFS ESM `import()` | 懒加载重块（`tiktoken` / `just-bash`） |
| :--- | :--- | :--- | :--- |
| HTTPS / 子路径（如 GitHub Pages） | 支持 | 支持（SW 拦截 `/scripts/extensions/third-party/*` 直读 IDB VFS） | 按需加载 |
| `http://127.0.0.1` / `localhost` | 支持 | 支持 | 按需加载 |
| 局域网非安全 `http://<lan-ip>` | **不支持**（浏览器安全上下文规范） | **不支持**（原生 ESM `import()` 绕过 JS fetch shim；VFS 仍支持读写与 `discover` 持久化） | 按需加载 |
| Single-File Lite | 不适用 | 不适用（内置 AST 改写 VFS 仅打包静态资源） | 默认排除以控体积 ≤ 18 MB |
| Single-File Full | 不适用 | 同上 | 全量内嵌离线可用 |

后端强依赖能力（如服务端 Git CLI、任意本地子进程 `/api/ai/vfs/bash`、原生 LAN listener）在浏览器运行时诚实返回 `501` 或显式 `CORS_PROXY_REQUIRED`（`422`），绝不静默伪造成功。

---

## 7. 门禁与验收入口

- 胶水预算与死文件防回流：`node scripts/check-glue-budget.mjs --target=<luker|sillytavern> --strict`
- 路由双向对账：`node scripts/scan-contracts.mjs --target=<luker|sillytavern>`
- Rust 薄壳依赖与权限边界：`npm run check:rust-boundaries`
- 依赖漏洞审计与报告：`node scripts/check-dependency-advisories.mjs`
- 全模式无头 Chromium E2E：`node scripts/e2e-verify.mjs --target=<luker|sillytavern> --modes=subpath-https,root-http,lan-http,singlefile-http,singlefile-file`
