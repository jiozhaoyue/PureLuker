# Journal — jiozhaoyue

## 2026-12-24 — PureLuker 独立纯胶水架构定型（0.0.1）

### 关键架构决策
1. **彻底独立与零私有协议**：清除本仓全部 `AIStudioBridge` / `ASB` 与 `__PURELUKER_BRIDGE__` 私有协议代码，删除 `src/shim/bridge-client.ts`，仅保留 Luker/ST 原生标准接口（`src/shim/generation-client.ts`）。
2. **纯胶水仓、零 `dist/` 入库**：仅保留 TS shim、构建脚本、黑白矢量图标与 CI 配置；不提交 `.upstream/` 或 `dist/`，产物仅经 CI 发布至 GitHub Pages、唯一滚动 `0.0.1` prerelease 与 `ghcr.io` Docker 镜像。
3. **三种标准传输模式**：
   - `frontend`：IndexedDB + 标准 OpenAI 兼容 `/v1/chat/completions` CORS 直连（主推官方 Gemini API）
   - `remote`：兼容 PureTavern 的 `PT/PL v1` 远程代理（`GET /v1/health`, `POST /v1/proxy`）
   - `native`：直连外部运行中的 SillyTavern / Luker / 兼容后端
4. **消除 `scan-contracts` 假绿**：直接用 `esbuild` 加载 `createVirtualApp().routes` 与上游 504 条路由精确对账（`151 implemented / 6 readonly_empty / 220 backend_required (501) / 127 degraded`）。
5. **内置插件底座尽量前端化**：新增 `state` / `chat_state` / `char_state` / `preset_state` / `vfs` / `turns` / `vectors`（余弦检索）及 `RFC 6902` JSON Patch，支撑记忆图、Card App、Workbench 文本 VFS 与本地向量库；`/api/ai/vfs/bash` 等强后端路由明确返回 `501`。
6. **全量 i18n 动态品牌替换 + Luker 风格 Docs 自动生成**：
   - 构建时递归替换 16 种 `locales/*.json` 中的品牌展示词 `Luker` → `PureLuker`（保留 URL 与对象键）。
   - `scripts/generate-docs.mjs` 直接从单真源生成 Editorial Manuscript 深色风格 `docs-site/index.html`（对齐上游 Luker VitePress 配色 `#1A1A1E` / `#2DD4BF` / `#FBBF24`）。

### 验收结果
- `npm run verify` 全绿：`tsc --noEmit`、`scan-contracts`、`build`（270 处 i18n 品牌词替换）、`vitest` 10/10、Chromium 子路径 E2E 零 404 / 零异常 / 零 console.error。
- 全仓 `aistudio|asb` 零残留；`git ls-files dist .upstream` 为空。
- 备注：`mini-trellis@0.4.8` 因上游 npm 缺 `mini-trellis-core@0.4.8` 安装失败，实际使用完整匹配版 `0.4.7`。

## 2026-12-26 — 故障排查与中断交接（HEAD `9748d06`）

- 已完成 `git fetch && git pull --ff-only` 同步至 `9748d06`，未改动项目源码。
- 在 `apps/vscode-extension/` 完成 `npm install --no-audit --no-fund` 与 `npm run compile`（生成未追踪 `out/` 与 `package-lock.json`），`vsce package` 在缺 `LICENSE` 交互提示处因用户要求立即收尾交接而终止，临时 `media/` 与 `/tmp/pl-vsix-out` 已清理。
- 已定位精确源码根因并写入 [HANDOFF.md](../../../HANDOFF.md) 与 [live-bugs-diagnosis.md](../../research/live-bugs-diagnosis.md)。

## 2026-12-26 — 架构级治本改码与交接（第 2 轮，基线 `9748d06`）

- **VS Code 扩展**：补全 `apps/vscode-extension/{LICENSE,.vscodeignore}` 与 `.gitignore`；实测 `npm run compile && npx --yes @vscode/vsce package --no-dependencies` 成功生成 VSIX（23.53 MB，1453 文件），临时目录已清理。
- **Chromium 现场抓包新根因**：定位 `smartFetchResponse` 调全局 `fetch` 穿透 `LittleWhiteBox` 等前端猴补丁循环、`dispatchApiRequest` 对 `/user/files/*` 404 错误穿透公网根路径，以及 `luker.ts` 缺 `checkForNewContent` 与 `enableCorsProxy`、`pack-overlay.mjs` 缺 `public/img/user-default.png`。
- **架构治本改码落盘**：
  - `src/runtime/shims/lan-listener.ts`、`src/runtime/shims/fetch-patch.ts`、`src/runtime/shims/update-settings.ts`、`src/runtime/shims/updater.ts`、`src/runtime/shims/github-archive-installer.ts`；
  - `src/shim/smart-fetch.ts`（`rawNativeFetch` 防重入）、`src/shim/update-center-adapter.ts`、`src/shim/entry.ts`；
  - `src/runtime/targets/luker.ts`、`src/runtime/ambient.d.ts`、`scripts/runtime-esbuild-plugin.mjs`、`scripts/pack-overlay.mjs`、`scripts/build.mjs`（直接调用上游 `src/frontend-bundles/index.js` + SW `502/503/504` 退避重试 + `manifest.json` `enctype`）、`scripts/build-singlefile.mjs`；
  - 强化 `scripts/check-glue-budget.mjs`（上游双阶段打包与全内置扩展覆盖、overlay 资产覆盖、适配器导出 100% 对齐、防自写与防循环扫描）并写入 3 个极限测试文件（`tests/lan-listener-contract.test.ts`、`tests/update-center-fsm.test.ts`、`tests/github-cors-installer.test.ts`）。
- **中断与待续**：因收到收尾交接指令，已回收正在执行 Rollup+Terser 的后台构建 `task-218`；`npm run typecheck` 通过，全量 `build`、`build:singlefile`、`check:glue`、`vitest`、真 SW + 503 注入 + 社区扩展 Chromium E2E 待下轮运行验绿后提交。

## 2026-12-26 — 架构/门禁/单测/E2E/CI 全套加固与中途交接（第 3 轮，基线 `9748d06`）

- **构建与单文件重构**：拆分 `scripts/build.mjs` 至 `scripts/build/{upstream-assets,runtime-bundles,pwa-sw}.mjs`（加 `.cache/webpack` 与 `metafile` 防泄漏检查）；`build-singlefile.mjs` 改用 `typescript` AST 改写导入并把 Lite 排除扩展至 `_assets/f/*/lib/pdf*.mjs` 与 `_assets/lazy.pdf*.js`（阶段实测降至 `12.26 MB / 2377` 条目）；修复 `generate-docs.mjs` `c.detailZh` 字段。
- **门禁与运行态稳态**：`check-glue-budget.mjs` 新增 `--target`、`--strict`、单文件真解包校验与 AST 方法键对账；`scan-contracts.mjs` 改为路由集合双向差集校验；`vfs/index.ts` 实现版本戳脏集合 `tx.done` 成功后再清除 + `pagehide` 强刷 + `getHealth()` + 自嵌套 `renameSync` 防护；`sw.js` 改单例 IDB + `onversionchange` + `8s` 超时退避；`vitest.config.ts`、`express-bridge.ts`、`browser-plugin-loader.ts`、`github-archive-installer.ts` 对齐 Node 测试环境（上轮修改后实测 `30/30` 通过）。
- **首轮 Chromium E2E 实测暴露并已落盘源码修复（待重打包验绿）**：
  - 修复 `luker.ts` 顶层静态导入 `.upstream` 路由导致 `initConfig` 前触发 `No config file path set` / `EISDIR '/app'`（改动态 `await import`）；
  - 修复 `entry.ts`：`BACKEND_API_RE` 补入 `cors/`、`pureLukerFetch` 不吞后端异常、同步拦截 `img.src`/`setAttribute`/`innerHTML` 阻断 `/thumbnail?...` 首屏 404，补全 XHR 响应头 API；
  - 升级 `scripts/e2e-verify.mjs`（RFC 6455 分片 WS、浏览器级 `Fetch.enable` 拦截 SW、503 混沌、mock GitHub CORS 安装、失败截图与诊断落盘）与 CI 双目标矩阵（`.github/workflows/{ci,_build-web,sillytavern,sync-upstream}.yml`）。
- **中断与校验边界**：因用户下达立即交接指令，已取消并停止 `task-250`（`pl-luker-verify-full.service`）；最新落盘后实测通过 `npm run typecheck`、`scan-contracts`（`luker` 492/504、`sillytavern` 327/339）与 11 个 workflow YAML 语法校验；因 `dist/web/` 在中断的 `build` 中被清空，全量 `npm run verify`、`sillytavern` 构建 E2E、授权后的 `EXT_SRC` 社区扩展复验与 VSIX 复测均列于 [HANDOFF.md](../../../HANDOFF.md) 待下轮完成。

## 2026-12-26 — 全面测试验绿、clippy 加固与双仓推送（第 4 轮，HEAD `6722ec3`）

- **`PureLuker`（已推送 `6722ec3`，`LOCAL = REMOTE`）**：
  - 全量验证绿灯：`typecheck`、`scan-contracts`（`luker` 492/504、`sillytavern` 327/339）、`check:glue --strict`（双目标：`pureluker-shim.js` 64.7 KB、`luker` Lite 12.27 MB / 2377 条目、`sillytavern` Lite 8.48 MB / 556 条目）、`vitest`（12 文件 / 30 用例）、`test:proxies`（Node / Go / Python；Python 改无副作用 `ast.parse` 避免污染 `__pycache__`）。
  - 双目标全矩阵无头 Chromium E2E **12/12 PASS**：`luker` Lite 5 模式 + `luker` Full 2 模式 + `sillytavern` Lite 5 模式（全部 `0 HTTP / 0 console / 0 exc`、`justBash=true`）。
  - 真实社区扩展 3 批共 14 个扩展流式 E2E 全绿：`T0` 四大扩展（2343f / 100.1 MB）、自家生态四扩展（`subpath-https` Range 分片，1719f / 31.5 MB）、工具六扩展（156f / 14.2 MB）。
  - VS Code VSIX 复验打包通过（2447 文件 / 22.86 MB，临时目录已清理）；13 个 workflow YAML、`node --check`、`shellcheck` 全过。
  - 修复 `cargo clippy --all-targets -- -D warnings` 检出的 `src-tauri/src/lib.rs:62` `manual_div_ceil` 并在 `.github/workflows/ci.yml` 补跑 `clippy`；`.github/workflows/vscode-vsix.yml` 切为 `npm ci` 配合入库的 `apps/vscode-extension/package-lock.json`（本地 `npm ci --dry-run` 通过）。
  - 深化 [ci-benchmark-and-tauritavern-eval.md](../../research/ci-benchmark-and-tauritavern-eval.md)（全量 13 个 YAML 对标表与「Web 直跑 JS Express vs TauriTavern Rust/WASM」分层融合结论）。
  - 未暂存历史追踪文件 `proxy/python/__pycache__/app.cpython-314.pyc`（待用户确认是否 `git rm --cached` 清理追踪）。
- **`ST-Vertex-PayGo`（已推送并同步 `a5fe732`）**：
  - 补齐 `scripts/e2e-neutral-bridge.mjs` 的 `/scripts/openai.js` 桩、DOM 控件、`eventSource.once` 及支持 Vertex Flex 的测试模型 `gemini-3.8-flash`；`check:glue PASS` + `474 pass / 0 fail / 3 skip` + `test:e2e:neutral PASS`；`fork/` 与 `jiozhaoyue-own/` 均快进同步至 `a5fe732`。
- **`ST-pack-transfer`（`task-47` 已自然跑完：521 / 532 通过，11 项失败全部落盘锚点）**：
  - 已通过 `npm test`（215/217 passed，2659 passed / 23 skipped）、`test:local-cloud` 7/7、`test:luker-tt` 14/14、`check:kb`、`check:offline`；修复 `docs/public/_data/kb/hosts.json` 缺失 `PureLuker (pl)` 后 `verify:rules` 29 项 MUST 全过。
  - 已修码待重构建复验（4 项）：`index.js` `plain`/`full` 私有云备份误挂 `preUploadGuard`（P0，`W9`）、`controls.e2e.cjs`、`lan-transfer.e2e.cjs`、`offline-single-file.e2e.cjs`（`O26`）。
  - 另定位未改码的 `setActivePackage` 多选反向删除真 bug（`S9`/`S13`，`src/ui/workbench-view.js:10581` & `index.js:4540`），其余 5 项失败（`D2`/`F1`/`E1`/`E2`/`A5`）与日志路径已完整登记于 [HANDOFF.md](../../../HANDOFF.md)。
