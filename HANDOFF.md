# PureLuker 交接文档（HANDOFF）

- **更新日期**：2026-12-25
- **当前版本**：`0.1.0-rc.2`（代码仓零 `dist/`、零 `.upstream/`）
- **在线入口**：
  - PureLuker（Web/PWA）：https://jiozhaoyue.github.io/PureLuker/
  - PureTavern（SillyTavern 自动化矩阵）：https://jiozhaoyue.github.io/PureLuker/st/
  - Docs：https://jiozhaoyue.github.io/PureLuker/docs/
  - 通用寄生单文件：`https://jiozhaoyue.github.io/PureLuker/pure-shim.js`
  - Docker：`ghcr.io/jiozhaoyue/pureluker`

## 一、本轮已完成并验绿事项

### 1. 外部授权台账（`cross-ops-repo`）
- 已提交并推送 `/home/jiozhaoyue/docker/luker`（`read-only`）登记，远端 SHA：`2ad3688deb6c611abf8723ae648ff6279dfd0860`。
- `ST-pack-transfer` 原已在 `st-ecosystem` 与 `allowed_paths` 内。

### 2. `ST-pack-transfer` 接入 `PureLuker`（`pl`）宿主识别与图标
- 已变基并推送，远端 SHA：`71cfac9f5b31d8a9b6f08669bf4afbf51af1a029`。
- `src/core/host-capabilities.js`：新增 `pl: 'PureLuker'`、`HOST_MATRIX.pl`（对齐 Luker 后端能力）与 `HOST_CAPABILITIES.assetList.pl`。
- `src/ui/host-bridge.js`：`HOST_REGISTRY` 最前注册 `pl`（`globalFlag: '__PURELUKER_SHIM__'`，优先于 `luker`/`st`），`hostLayoutCode('pl') -> 'l'`，补齐恢复端点、选择透传与账户窗口映射。
- `src/data/ui-tokens.js`、`src/data/target-ui.js`、`src/ui/workbench-view.js`：新增 `pl` 品牌令牌、`PL` 徽标及由 `PureLuker/assets/icons/favicon.svg` 字节级编码的 `ICON_PL`。
- 验收：`detect-host` / `target-ui` / `st-restore-plan` / `single-source-guard` **101/101 PASS**，`npm run build` PASS（2.44s）。

### 3. `PureLuker` / `PureTavern` 核心缺陷修复与升级
- **修复 `node-fetch` 锁流崩溃**：[src/runtime/shims/pkgs/node-fetch.ts](./src/runtime/shims/pkgs/node-fetch.ts) 改为懒加载 `body` getter，消除 `body stream already read`（ST `/api/horde/text-models` 500 → 200）。
- **修复 `PureTavern` 首启 `QR could not be saved`（HTTP 400）**：[src/runtime/targets/sillytavern.ts](./src/runtime/targets/sillytavern.ts) 空 `QuickReplies/` 自动种入标准 `Default.json`。
- **修复 `host-sync` 契约崩溃并补齐角色/预设同步**：[src/shim/host-sync.ts](./src/shim/host-sync.ts) 修复 `string`/`Uint8Array` base64 错配，补齐角色 PNG `export/import` 与 OpenAI `/api/presets/save` 双向同步；[tests/host-sync.test.ts](./tests/host-sync.test.ts) 移除假 Mock。
- **修复 Service Worker 第三方扩展 404**：[scripts/build.mjs](./scripts/build.mjs) 对齐 VFS 真实 IndexedDB `keyPath: 'path'`、`/app/public/scripts/extensions/third-party/...` 前缀与 `rec.bytes`。
- **统一四端代理协议与真 SSE 流式**：
  - [src/shim/smart-fetch.ts](./src/shim/smart-fetch.ts) 新增 `smartFetchResponse()` 接入 Tauri `pureluker_sse_forward` 与 Harmony `requestInStream` 流式转发，透传 `AbortSignal` 并剥离解压后 `content-length`/`content-encoding`。
  - [src/shim/entry.ts](./src/shim/entry.ts) 后端出站 `node-fetch` 改为统一走 `remoteClient.sendProxy` / 静态导入 `smartFetchResponse`。
  - [proxy/node/server.mjs](./proxy/node/server.mjs)、[proxy/go/main.go](./proxy/go/main.go)、[proxy/python/app.py](./proxy/python/app.py) 统一兼容 `PT/PL v1` 健康检查、嵌套/扁平请求体与 `bodyBase64`。
- **多端薄壳修复与 Tauri v2 最小权限**：
  - [src-tauri/src/lib.rs](./src-tauri/src/lib.rs) 补齐 `body_base64` 解码（HTTP + SSE）；`Cargo.lock` 对齐 `0.1.0-rc.2`。
  - [src-tauri/build.rs](./src-tauri/build.rs)、[src-tauri/capabilities/default.json](./src-tauri/capabilities/default.json)、[src-tauri/capabilities/multi-webview.json](./src-tauri/capabilities/multi-webview.json)：声明全部 9 个自定义命令权限，子窗口 `pl_wv_*` 仅授权 `allow-host-wv-emit-host`，不暴露 SSRF 转发权限。
  - [apps/harmony/entry/src/main/ets/local/LocalBackendProxy.ets](./apps/harmony/entry/src/main/ets/local/LocalBackendProxy.ets) 补齐 `bodyBase64`；[MultiWebViewBridge.ets](./apps/harmony/entry/src/main/ets/local/MultiWebViewBridge.ets) 复用实例切换 URL 时调用 `loadUrl`。
  - [apps/vscode-extension/src/extension.ts](./apps/vscode-extension/src/extension.ts) 与 [scripts/serve-static.mjs](./scripts/serve-static.mjs) 增加 `decodeURIComponent` 异常处理与严格路径前缀校验，缺失静态文件不再 fallback 成 `index.html`。
- **纯 JS 服务端插件加载器**：新增 [src/runtime/plugins/browser-plugin-loader.ts](./src/runtime/plugins/browser-plugin-loader.ts) 并接入 [src/runtime/targets/luker.ts](./src/runtime/targets/luker.ts)、[src/runtime/targets/sillytavern.ts](./src/runtime/targets/sillytavern.ts)（暴露 `GET /api/pureluker/plugins`，对原生依赖、`pkg.type === 'commonjs'` 与 `*.cjs` 插件诚实标注 `unsupported_native`）。
- **后端真实 BPE 分词器懒加载**：[src/runtime/shims/pkgs/tiktoken-adapter.ts](./src/runtime/shims/pkgs/tiktoken-adapter.ts) 与 [src/runtime/shims/pkgs/browser-boundaries.ts](./src/runtime/shims/pkgs/browser-boundaries.ts) 接入懒加载块 `tiktoken.browser.js`（后台异步加载并缓存 `getEncoding`，加载前/离线单文件保留轻量估算兜底），覆盖 PureLuker 与 PureTavern 双目标。
- **浏览器端 `node:http.request` 与 VFS 运行态补全**：
  - [src/runtime/shims/http.ts](./src/runtime/shims/http.ts) 实现基于 `__PURELUKER_OUTBOUND_FETCH__` / `fetch` 的流式 `ClientRequest`（`request` / `get`）并剥离解压后 `content-encoding`/`content-length`，支撑 Luker 内置 `isomorphic-git` Smart HTTP 克隆。
  - [src/runtime/vfs/index.ts](./src/runtime/vfs/index.ts) 与 [scripts/runtime-esbuild-plugin.mjs](./scripts/runtime-esbuild-plugin.mjs) 补齐 `ReadStream`/`WriteStream` 类导出、`readlink`/`symlink` 与 `setImmediate`/`clearImmediate` 垫片（[src/runtime/targets/luker.ts](./src/runtime/targets/luker.ts)、[src/runtime/targets/sillytavern.ts](./src/runtime/targets/sillytavern.ts)），消除 `send`/`destroy` 运行时异常与 `isomorphic-git` `bind` 崩溃。
  - [scripts/build.mjs](./scripts/build.mjs) 在双目标 `lib.js` 补齐 `window._ = lodash` 遗留全局暴露，打通 `JS-Slash-Runner` 与 `ST-Prompt-Template` 激活。
- **产物、体积预算与 CI**：
  - [targets/luker.json](./targets/luker.json) 开启 `emitUniversalShim: true`（产出 `dist/web/pure-shim.js`）。
  - [.github/workflows/sillytavern.yml](./.github/workflows/sillytavern.yml) 补上 `src/runtime/**` 触发路径。
  - [scripts/build-singlefile.mjs](./scripts/build-singlefile.mjs) Lite 模式排除冗余 `NotoSans*` 字体与开发文件并为 `NotoSans*/stylesheet.css` 注入空桩；[scripts/check-glue-budget.mjs](./scripts/check-glue-budget.mjs) 恢复 `18 MB` 硬上限（实测 PureLuker **13.32 MB**、PureTavern **7.45 MB**）。
  - [scripts/e2e-verify.mjs](./scripts/e2e-verify.mjs) 适配 `sillytavern` 目标断言。
- **SQLite 级属性测试基座**：新增 `fast-check`（devDependency），[tests/vfs-property.test.ts](./tests/vfs-property.test.ts)、[tests/express-bridge-property.test.ts](./tests/express-bridge-property.test.ts)、[tests/browser-plugin-loader.test.ts](./tests/browser-plugin-loader.test.ts)。

### 4. 已完成验收
- `npm run typecheck`：PASS
- `npm test`（`vitest`）：**9 文件 21/21 PASS**（含 `fast-check` VFS 4000 次随机操作模型对照、ExpressBridge 随机二进制/流式、`js-tiktoken` 真实 `o200k_base` 往返、`http.request` 流式与头剥离、`*.cjs` / `commonjs` 插件分类）
- `scan-contracts`：`luker` 492/504 PASS；`sillytavern` 327/339 PASS
- `build` + `build-singlefile --flavor=lite` + `check:glue`：**全部 PASS**（`pureluker-shim.js` 53.5 KB、`pureluker-backend.js` 3.61 MB、`PureLuker` Lite 13.32 MB、`PureTavern` Lite 7.45 MB）
- `cargo check --offline` 与 `cargo test --offline`（含 `AppManifest` 与 `multi-webview.json`）：**PASS**
- `go vet ./...`、`py_compile`、`proxy/node` health 与 Git Smart HTTP `info/refs` 转发 smoke：**全部 PASS**
- 双目标 4 模式 E2E：**PureLuker 4/4 PASS**（`sysExts=19`）、**PureTavern 4/4 PASS**（`sysExts=14`），均 `httpErr=0 / consoleErr=0 / exc=0 / reload=true`（含 `subpath-https`、`root-http`、`singlefile-http`、`singlefile-file`）。
- Docker 真实数据（只读取样，零密钥）导入导出往返与刷新持久化：**PASS**（551,901B PNG 角色卡字节级一致）
- 无头 Chromium 深度运行态验收：**全部 PASS**（`Page exceptions: 0`）：
  - 服务端插件：`hello-esm` 状态 `loaded` 且 `GET /api/plugins/hello-esm/ping` HTTP 200 `{pong:true,from:'browser-esm'}`；真实 Docker 插件 `st-delegation-of-authority`、`st-vertex-paygo-server` 均诚实标注 `unsupported_native`。
  - 9 个真实社区扩展矩阵（Service Worker `hasController: true`，零扩展资源 404，全部 `discover` + `manifest.json` 200 + `imported: true`）：`JS-Slash-Runner`、`ST-Prompt-Template`、`LittleWhiteBox`、`ST-BgLoader`、`shujuku-rebuild`、`SillyTavern-ChatVault`、`st-api-wrapper`、`Extension-QuickPersona`、`QR` **9/9 PASS**（空白档案未导入扩展用户数据时的 `LittleWhiteBox_*.json` / `st-bg-loader-*.json` / `persona undefined` 为可选文件 404）。
  - 懒加载 `tiktoken.browser.js`：实测 `/api/tokenizers/openai/encode` 自动从估算 `[1,2,3,4,5,6]` 升级为真实 BPE `[9906,11,30688,43,3178,261,0]`（`["Hello",","," Pure","L","uk","er","!"]`）。
  - 真实 `isomorphic-git` 克隆：本地 `git http-backend` 经 `POST /api/extensions/install` 返回 HTTP 200 并写入 VFS `pl-git-smoke`；`proxy/node/server.mjs` 转发 `info/refs?service=git-upload-pack` HTTP 200。

## 二、待外部环境/CI 复验项

1. **真机 / CI 复验**：在 Tauri 2 桌面 / Android 实机环境验收 `multi-webview.json` 子窗口 `host_wv_emit_host` 回传与 `pureluker_sse_forward` 真流式。
2. **VS Code 扩展编译打包验证**：本机 `apps/vscode-extension/node_modules` 未安装，需在 CI `vscode-vsix.yml`（或本地 `npm install` 后）跑通 `npm run compile` 与 `vsce package`。
