# PureLuker 线上故障与全链路排查交接档案（2026-12-26）

- **会话基线**：`main...origin/main` @ `9748d06`（第 2 轮已落盘全量架构级治本代码、硬门禁与极限单元测试，等待下轮运行完整构建与 Chromium E2E 验绿）
- **当前状态**：第 2 轮实测完成 Chromium 现场抓包与 VS Code VSIX 实产，已完成所有定位根因的架构修复落盘，并按收尾交接指令停止后台构建任务 `task-218` 归档收口。
- **外部只读授权目录**：`/home/jiozhaoyue/docker/luker`（只读取样社区扩展，未修改）

---

## 三、第 2 轮新增实测事实与已落盘修复索引（2026-12-26 09:02）

1. **Chromium 无头抓包新定位根因**：
   - `LittleWhiteBox/dist/host/plugin.js:83` 与前端多层 fetch 包装（`bootstrap-hydration.js` -> `init.js` -> `ws-delivery.js` -> `frontend-log-manager.js` -> `fetch-patch.js` -> `pureluker-shim.js`）因 `smartFetchResponse` 调全局 `fetch()` 被后端出站请求重入；已改用模块初始化时捕获的 `rawNativeFetch` 斩断。
   - `dispatchApiRequest` 原将非 `/api/` 的 VFS 404 回退至静态宿主，导致 `/user/files/LittleWhiteBox_*.json` 在 VFS 不存在后再次向 `https://jiozhaoyue.github.io/user/files/...` 发起公网 404 请求；已将静态回退收窄为仅限 `/backgrounds/` 与 `/scripts/extensions/third-party/`。
   - `luker.ts` 启动未开启 `enableCorsProxy: true`（缺失 `/proxy/` 与 `/cors/` 代理）且未执行 `checkForNewContent`，同时 `pack-overlay.mjs` 漏打包 `/app/public/img/user-default.png`；均已修复并挂载 `corsProxyMiddleware` 到 `/cors/:url(*)`。
   - 真实 `LittleWhiteBox`（425 MB 含 `.git`）与 `ST-Prompt-Template`（99 MB）全量挂载需跳过 `.git`/`node_modules`/大体积非运行文件（`sw.js` 在未禁用且 SW 未纳入 CDP `Fetch` 时会绕过页面拦截直打公网 404，下轮 E2E 须使用 `Target.setAutoAttach`）。
2. **VS Code 扩展打包验证**：
   - 已补充 `apps/vscode-extension/{LICENSE,.vscodeignore}` 与 `.gitignore`；`npm run compile && npx --yes @vscode/vsce package --no-dependencies` 退出码 `0` 产出 23.53 MB VSIX（1453 文件），已校验包内容并清理临时目录。
3. **本轮落盘文件与待验项**：
   - 新增/修改全部文件及下轮验证命令清单见 [HANDOFF.md](../../../HANDOFF.md)；`npm run typecheck` 在 `src/runtime/ambient.d.ts` 修复后通过（最后一次修改门禁与测试后待下轮统一跑 `npm run verify` + Chromium 极限 E2E）。

---

## 一、本轮实际执行的命令与真实结果

1. **仓库同步与状态检查**
   - `git fetch && git pull --ff-only`：返回已是最新（`9748d06`）。
   - `git --no-pager show 9748d06 --stat`：确认上一轮提交状态与 `.upstream/`、`dist/` 存在。
2. **GitHub Pages 问题文件单点探测**
   - `curl -I -m 15 --speed-limit 1024 --speed-time 15` 探测：
     - `https://jiozhaoyue.github.io/PureLuker/scripts/extensions/workbench/model/modules.js` → `HTTP/2 200`（`content-length: 20396`）
     - `https://jiozhaoyue.github.io/PureLuker/scripts/extensions/stable-diffusion/illustration/quick-tiers.js` → `HTTP/2 200`（`content-length: 13352`）
   - 本地 `dist/web/scripts/extensions/workbench/model/modules.js`（20,396 B）与 `dist/web/scripts/extensions/stable-diffusion/illustration/quick-tiers.js`（13,352 B）均存在。
3. **`apps/vscode-extension` 本地依赖、编译与打包实测**
   - 复制 `dist/web` 至临时目录 `apps/vscode-extension/media/web`。
   - `npm install --no-audit --no-fund`：成功，`added 4 packages`（生成 `apps/vscode-extension/node_modules/` 与 `apps/vscode-extension/package-lock.json`）。
   - `npm run compile`（`tsc -p ./`）：成功生成 `apps/vscode-extension/out/`。
   - `npx --yes @vscode/vsce package --no-dependencies -o /tmp/pl-vsix-out/PureLuker-dev.vsix`：执行至 `WARNING LICENSE, LICENSE.md, or LICENSE.txt not found` → `Do you want to continue? [y/N]` 交互等待；因收到立即收尾交接指令，取消后台任务 `task-145`（未产出 `.vsix`）。
   - 清理工作：使用 `gio trash apps/vscode-extension/media` 清理临时复制的静态资源，删除 `/tmp/pl-vsix-out`。当前 `git status -sb` 仅含文档修改与 `apps/vscode-extension/out/`、`apps/vscode-extension/package-lock.json`（`node_modules/` 已被 `.gitignore` 忽略）。
4. **未及执行的项（已如实登记）**
   - 本轮未执行无头 Chromium 复现 `ST-Prompt-Template` / `LittleWhiteBox`、未执行任何源码修改、未完成 `.vsix` 产物生成、未运行 `npm run verify`。

---

## 二、逐项根因定位与代码证据（基于本轮实读文件）

### 问题 1：`[sync] backend route failed TypeError: t.reconcile is not a function`（HTTP 500）

- **用户日志**：
  - `[sync] backend route failed TypeError: t.reconcile is not a function at pureluker-backend.js:487:18346`
  - `[data-window] sync backend refresh failed Error: HTTP 500 at loadBackends (lan-sync.js:154:24)`
- **实读证据**：
  - [scripts/runtime-esbuild-plugin.mjs](../../scripts/runtime-esbuild-plugin.mjs#L117-L121) 与 [L157-L162](../../scripts/runtime-esbuild-plugin.mjs#L157-L162) 将 `.upstream/src/lan-listener.js` 替换为 `virtual:lan-listener`：
    `managedLanListener = { start: async () => {}, stop: async () => {}, getStatus: () => ({ running: false }) }`。
  - [.upstream/src/endpoints/sync-backends.js](../../.upstream/src/endpoints/sync-backends.js#L250-L307) 在 `GET /backends` 调用 `await lanListener.reconcile()`（L255）及 `await lanListener.getStatusForOwner(owner)`（L256），在 `DELETE /backends/:id` 调用 `await lanListener.releasePairingHold(backendId)`（L304）及 `await lanListener.reconcile()`（L305）。
  - [.upstream/src/sync/sync-service.js](../../.upstream/src/sync/sync-service.js) L100/106/111 同样调用 `await managedLanListener.reconcile()`。
  - 原型 [.upstream/src/lan-listener.js](../../.upstream/src/lan-listener.js#L1127) 定义了 `reconcile()` 在禁用态返回 `Promise.resolve(createEmptyStatus('disabled'))`。
- **治本方向**：核对 `.upstream/src/lan-listener.js` 全部导出与方法签名（如 `reconcile`、`getStatusForOwner`、`releasePairingHold`、`markMigrationInFlight`、`releaseMigrationHold` 等），统一对齐 `virtual:lan-listener` 浏览器只读/禁用态契约，并给 `/api/sync/v1/*` 全套路由写集成测试。

### 问题 2：更新通道（"选择更新通道"）一直显示 GitHub 错误且无法选择

- **实读证据**：
  - [.upstream/public/index.html](../../.upstream/public/index.html#L5263-L5264) 存在 `#luker_update_ring` 下拉框；[.upstream/public/script.js](../../.upstream/public/script.js#L857-L892) 与 [L7256-L7266](../../.upstream/public/script.js#L7256-L7266) 将其绑定至 `createUpdateCenterController(...)`，并以 `isAdmin()` 控制显隐（[.upstream/public/scripts/user.js](../../.upstream/public/scripts/user.js#L166-L176) 在 `accountsEnabled === false` 时返回 `true`）。
  - [.upstream/public/scripts/update-center.js](../../.upstream/public/scripts/update-center.js#L1660-L1713) 与 [.upstream/public/scripts/lens-shared/onboarding-modal.js](../../.upstream/public/scripts/lens-shared/onboarding-modal.js#L206-L251)：
    - 首次启动 `/version` 返回 `updateRing: null`（[.upstream/src/update-settings.js](../../.upstream/src/update-settings.js#L6-L85) 读写 `node-persist` 键 `luker:update-settings:v1`，落盘于 [src/runtime/shims/pkgs/node-persist.ts](../../src/runtime/shims/pkgs/node-persist.ts) `/app/data/_storage/`）。
    - `runStartupCheck()`（L1733-L1740）弹出 Modal 1（`showRingOnboardingModal`），确认时执行 `persistRing()`（`POST /api/users/update/ring`，[.upstream/src/endpoints/users-admin.js](../../.upstream/src/endpoints/users-admin.js#L359-L371)）紧接着执行 `safeManualCheck()`（`POST /api/system/update-check`，[.upstream/src/endpoints/system-update.js](../../.upstream/src/endpoints/system-update.js#L33-L56)）。
    - `checkForUpdates()`（[.upstream/src/updater.js](../../.upstream/src/updater.js#L1955-L2087)）读取 `/app/package.json`（由 [scripts/pack-overlay.mjs](../../scripts/pack-overlay.mjs#L29) 打包自 `.upstream/package.json`，其 `repository` 为 `funnycups/Luker`），并调用 `fetchLatestRelease()`（L1140-L1187）或 `fetchDevBranchStatus()`（L1515-L1591），附带 `buildGithubHeaders()`（L1061-L1066：`Accept: application/vnd.github+json`, `'User-Agent': 'Luker-Updater'`）经 `node-fetch` -> `__PURELUKER_OUTBOUND_FETCH__` -> `smartFetchResponse` 直连 `https://api.github.com/repos/...`。
    - 当 `api.github.com` 限流/失败/CORS 异常时，`safeManualCheck()` 返回 `{ status: 'error', updateCheckError }`，随后 `runOnboardingFlow()` 打开 Modal 2（`openUpdateCenter`）显示红框错误 `Could not check for updates`；用户在 Modal 2（`triggerRingChange` L686）或设置下拉框（`changeRingFromSettings` L1797）切任何选项都会再次触发 `safeManualCheck()` 并再次陷入 `error` 状态；且 Modal 2 下拉框仅含 `release`/`prerelease`/`dev` 三个上游通道（无本地 FS / Pages 自动更新等 PureLuker 宿主语义）。
- **治本方向**：
  - 将 PureLuker 的更新模型与上游 `funnycups/Luker` 的 Git/npm 自更新模型从架构上解耦：区分部署形态（GitHub Pages 自动更新 / 本地 FS 或离线包 / 跟随 PureLuker Releases），通道选择持久化必须独立且无条件成功，禁止因远端 GitHub API 不可达而阻断通道选择或弹窗报错死锁；若需查远端更新则指向 PureLuker 目标仓库且不发送触发 CORS 预检的 `User-Agent` 头并优雅降级。

### 问题 3：内置扩展 `workbench` / `stable-diffusion` 在 GitHub Pages 报 `503` 加载失败

- **用户日志**：
  - `PureLuker/scripts/extensions/workbench/model/modules.js:1 Failed to load resource: the server responded with a status of 503 ()`
  - `Could not activate extension workbench TypeError: Failed to fetch dynamically imported module: https://jiozhaoyue.github.io/PureLuker/scripts/extensions/workbench/index.js`
  - `PureLuker/scripts/extensions/stable-diffusion/illustration/quick-tiers.js:1 Failed to load resource: the server responded with a status of 503 ()`
  - `Could not activate extension stable-diffusion TypeError: Failed to fetch dynamically imported module: https://jiozhaoyue.github.io/PureLuker/scripts/extensions/stable-diffusion/index.js`
- **实读证据**：
  - [.upstream/public/scripts/extensions.js](../../.upstream/public/scripts/extensions.js#L973-L986)：上游 `resolveExtensionJsUrl` 原生支持读取 `globalThis.__LUKER_EXT_BUNDLES__[name]` 加载单文件打包后的扩展入口。
  - 上游 [.upstream/src/frontend-bundles/index.js](../../.upstream/src/frontend-bundles/index.js)、[rollup-builder.js](../../.upstream/src/frontend-bundles/rollup-builder.js)、[index-html-renderer.js](../../.upstream/src/frontend-bundles/index-html-renderer.js)、[webpack-serve.js](../../.upstream/src/middleware/webpack-serve.js) 与 [.upstream/webpack.config.js](../../.upstream/webpack.config.js) 实现了 Webpack + Rollup 前端打包，把核心与内置扩展收敛为扁平 chunk 避免冷启动数百个散文件请求。
  - PureLuker 的 [scripts/build.mjs](../../scripts/build.mjs#L42-L189) 直接拷贝整个 `.upstream/public/`，仅用正则重写根相对路径（未打包核心模块与内置扩展散文件），且 `sw.js`（L426-L549）只预缓存 6 个根文件、对其它请求无 503 退避重试。此外 [scripts/e2e-verify.mjs](../../scripts/e2e-verify.mjs#L388) 注入了 `window.__PL_DISABLE_SW__ = true`，未覆盖真实 Service Worker 行为与高并发 CDN 503 容错。
- **治本方向**：在构建期直接集成/复用上游双阶段前端打包（或按扩展粒度打包 `__LUKER_EXT_BUNDLES__` / 静态合并 chunk，适配子路径与 `file://` 单文件），把启动请求数从数百个降至十位数，并在 `sw.js` 增加瞬态 502/503/504 指数退避重试且绝不缓存错误响应。

### 问题 4：安装扩展走 Git 触发 GitHub CORS 报错 & `fetch` 二次劫持链

- **用户日志**：
  - `Access to fetch at 'https://github.com/jiozhaoyue/st-pack-transfer/info/refs?service=git-upload-pack' from origin 'https://jiozhaoyue.github.io' has been blocked by CORS policy`
  - 栈追踪：`pureluker-shim.js` -> `pureluker-backend.js` -> `frontend-log-manager.js` -> `ws-delivery.js` -> `init.js`
- **实读证据**：
  - [.upstream/src/endpoints/extensions.js](../../.upstream/src/endpoints/extensions.js#L810-L939) 在纯前端模式下因 [browser-boundaries.ts](../../src/runtime/shims/pkgs/browser-boundaries.ts#L72-L75) 的 `simpleGit()` 拒绝执行而回落至 `isomorphic-git`（`cloneWithIsomorphicRetry`）。
  - [.upstream/src/git/http-client.js](../../.upstream/src/git/http-client.js#L251-L465) 通过 `node:http`/`node:https`（[src/runtime/shims/http.ts](../../src/runtime/shims/http.ts#L250-L369)）调用 `globalThis.__PURELUKER_OUTBOUND_FETCH__` -> `smartFetchResponse()`（[src/shim/smart-fetch.ts](../../src/shim/smart-fetch.ts#L265-L409)）。当用户在纯网页（无 Tauri/Harmony/VS Code/扩展桥/远程 CORS 代理）下执行 `git clone` 时，浏览器直连 `github.com` 必然触发 CORS。
  - 同时，[.upstream/src/fetch-patch.js](../../.upstream/src/fetch-patch.js#L11-L62) 在 `pureluker-backend.js` 内再次覆写了 `globalThis.fetch`（排在 `init.js` 的 `__lukerEarlyFetchBridge`、`ws-delivery.js`、`frontend-log-manager.js` 之后，且位于 `pureluker-shim.js` 之下），在 `ClientRequest` 未命中 `__PURELUKER_OUTBOUND_FETCH__` 或 `smartFetch` 退回 `fetch` 时会多层穿透。
- **治本方向**：
  - 解决 `.upstream/src/fetch-patch.js` 与 `pureluker-shim.js` 的 `globalThis.fetch` 拦截优先级与递归边界。
  - 浏览器无 CORS 代理时安装 GitHub 扩展：架构上支持明确的能力提示与代理引导 / 接入无 CORS 限制的 GitHub 归档或镜像解析通道（如 `api.github.com` / 用户配置的 CORS proxy / `ST-pack-transfer` 原生安装流），避免直接对 `github.com/.../git-upload-pack` 裸发必败请求后再返回晦涩 `500 Failed to fetch`（还注意 `formatExtensionErrorResponse` L450 将 `TypeError: Failed to fetch` 误判为 HTTP 500 而非 502/能力提示）。

### 问题 5：社区扩展 `ST-Prompt-Template` 与 `LittleWhiteBox` 外部跨域探测报错

- **已读取文件**：
  - `ST-Prompt-Template`（`/home/jiozhaoyue/docker/luker/data/default-user/extensions/ST-Prompt-Template/`，`manifest.json` 1.17.9，`js: dist/index.js`）：静态扫描 `src/`（排除 `3rdparty/`）与 `dist/index.js` URL，暂未在 `src/` 发现主动外部 `fetch`，需结合 Chromium 动态运行确认（疑似启动器/宿主/或与 `LittleWhiteBox` 同屏并发加载时的控制台上下文）。
  - `LittleWhiteBox`（`/home/jiozhaoyue/docker/luker/data/default-user/extensions/LittleWhiteBox/`，`manifest.json` 3.4.2，`js: dist/host/plugin.js`）：静态检索在非测试运行文件中命中多处外域 URL 与代理探测：
    - `modules/plugin-update/update-service.js:75`：`https://api.github.com/repos/${repository}`
    - `modules/scheduled-tasks/scheduled-tasks.js:2196`：`CLOUD_TASKS_API = 'https://task.whitelittlebox.qzz.io/'`
    - `dist/host/plugin.js`：`https://api.gateio.ws/api/v4/futures/usdt`、`https://data-api.binance.vision/api/v3`、`https://files.catbox.moe/0ryoa5.mp3`
    - `modules/story-summary/vector/utils/embedder.worker.js:14`：`https://cdn.jsdelivr.net/npm/@xenova/transformers@2.17.2`
    - `core/wrapper-inline.js:380-381`：先直接 `fetch(url)`，失败后再探测 `/cors/` + `url`。
    - `modules/iframe-renderer.js:175`：`fetch(url, { mode: 'cors', signal })`。
- **下轮待办**：用无头 Chromium 挂载 Docker 目录内真实 `ST-Prompt-Template` 与 `LittleWhiteBox`，开启全量网络与控制台监听，抓齐 5 处具体外部跨域探测报错并从传输/后端路由层统一收敛。

### 问题 6：`user-default.png` 404 与其它日志

- **实读证据**：
  - [.upstream/default/content/settings.json](../../.upstream/default/content/settings.json#L6) 与 [index.json](../../.upstream/default/content/index.json#L111) 默认 `"user_avatar": "user-default.png"`。
  - [.upstream/src/users/config.js](../../.upstream/src/users/config.js#L6)：`PUBLIC_USER_AVATAR = '/img/user-default.png'`；文件实体存在于 `.upstream/public/img/user-default.png` 与 `dist/web/img/user-default.png`。
  - [.upstream/public/scripts/personas.js](../../.upstream/public/scripts/personas.js#L103-L157) 定义 `USER_AVATAR_PATH = 'User Avatars/'`，`getUserAvatar()` 返回 `User Avatars/<id>`，`reloadUserAvatar()` 等处调用 `getThumbnailUrl('persona', user_avatar)` -> `/thumbnail?type=persona&file=user-default.png`。
  - [.upstream/src/endpoints/thumbnails.js](../../.upstream/src/endpoints/thumbnails.js#L221-L287) 读取 `request.user.directories.avatars`（即 `/app/data/default-user/User Avatars/user-default.png`），缺失时返回 `404`；且对比 [src/runtime/targets/sillytavern.ts](../../src/runtime/targets/sillytavern.ts#L75-L76) 与 [src/runtime/targets/luker.ts](../../src/runtime/targets/luker.ts)，`luker.ts` 启动时未调用 `checkForNewContent`（需核查 `.upstream/src/endpoints/content-manager.js` 与 `users.js` 是否已自动执行用户头像播种，以及前端何处拼出了 `/PureLuker/User Avatars/user-default.png` 或 `/PureLuker/user-default.png`）。
- **其他已核查文件清单**（全部在本轮完整或分段读过）：
  - `src/shim/entry.ts`、`src/shim/smart-fetch.ts`、`src/shim/transport-ui.ts`、`src/shim/host-sync.ts`
  - `src/runtime/targets/luker.ts`、`src/runtime/targets/sillytavern.ts`、`src/runtime/bridge/express-bridge.ts`、`src/runtime/vfs/index.ts`、`src/runtime/plugins/browser-plugin-loader.ts`、`src/runtime/shims/http.ts`、`src/runtime/shims/pkgs/{node-fetch,node-persist,multer,browser-boundaries}.ts`
  - `scripts/{build,build-singlefile,check-glue-budget,e2e-verify,pack-overlay,runtime-esbuild-plugin,scan-contracts}.mjs`
  - `apps/vscode-extension/{package.json,src/extension.ts}`、`.github/workflows/vscode-vsix.yml`
  - `.upstream/src/{server/create-app.js,fetch-patch.js,updater.js,update-settings.js,util/version.js,users/directories.js}`
  - `.upstream/src/endpoints/{avatars.js,content-manager.js,extensions.js,sync-backends.js,system-update.js,thumbnails.js,users-admin.js}`
  - `.upstream/src/git/http-client.js`、`.upstream/src/middleware/webpack-serve.js`、`.upstream/src/frontend-bundles/{index,rollup-builder,index-html-renderer}.js`
  - `.upstream/public/{init.js,script.js,manifest.json}`、`.upstream/public/scripts/{extensions,frontend-log-manager,lan-sync,personas,update-center,user}.js`、`.upstream/public/scripts/lens-shared/onboarding-modal.js`、`.upstream/public/scripts/lib/popup-dialog.js`
  - 另按 L0-40 只读诊断过宿主门禁 `~/.config/AGY Lab/gemini/config/hooks.json`、`~/.local/share/agent-gate/{agent-gate.mjs,rules.json}`（未修改）。
