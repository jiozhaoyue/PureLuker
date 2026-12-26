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

## 2026-12-26 — 云端 CI `lan-http` 修复、`dist/web` 瘦身与 L2 工程治理落地（第 5 轮，HEAD `da6ef82`）

- **`PureLuker`（已推送 `da6ef82`，`LOCAL = REMOTE`）**：
  - **云端 CI 红灯修复**：定位 `6722ec3` / `e35ecdb` 云端 `CI`（`51923425934` / `51924071347`）失败真因为 `lan-http`（非安全上下文无 SW）安装 `mock-ext` 后重载触发原生 ESM `import()` 404 时序竞争；已收紧 `scripts/e2e-verify.mjs` 的 `expectSw` 仅限 `subpath-https`/`root-http`，并在 `!window.isSecureContext` 时将 `third-party/mock-ext` 写入 `extension_settings.disabledExtensions`（兼顾 parent path 不存在时走 `op: 'add', path: '/extension_settings'`），保留 `ghInstallOk` + `discover` 持久化验证且零 404。
  - **`dist/web` 2440 文件真相审计与安全瘦身**：实测原 `dist/web` 为 2440 文件 / 47.01 MB 逻辑（55 MB 磁盘），其中 `_assets/f/` 933 文件（368.6 KB，被 `importmap` 933 条精确引用）+ 原位 thin facade 933 文件（360.4 KB，兼容第三方社区扩展相对路径 `import`）共占 76.5% 文件数。已于 `scripts/build/upstream-assets.mjs` 安全裁剪 30 个零引用开发/遗留文件及 18 个 `webfonts/NotoSans/*.woff` 旧格式回退（`luker` 省 4.37 MB 降至 **2410 文件 / 42.65 MB 逻辑 / 51 MB 磁盘**；`sillytavern` 裁 23 文件省 4.55 MB 降至 **587 文件 / 32.09 MB 逻辑**，`PureTavern-lite.html` 8.48 → 8.38 MB），并在 `scripts/check-glue-budget.mjs` 增设防回流门禁与体积分类打印。
  - **L2 工程治理落地**：新增 `scripts/check-rust-boundaries.mjs`（6 个直接依赖禁区 + 9 条 Tauri 命令 ↔ `capabilities` 双向对齐 + `multi-webview` 最小权限 + 版本一致性）、`scripts/check-dependency-advisories.mjs`（直连 `registry.npmjs.org` 实测 `npm audit` 零高危 + 拦截缺失 `cargo-audit` 假绿，支持 `--fix-rust`）、`docs/FrontendHostContract.md`（同步链入 `README.md` / `README_cn.md`）；`src-tauri/src/lib.rs` 以 `#[cfg(not(mobile))]` 包裹桌面专属 `inner_size`；`ci.yml` 接入 `check:rust-boundaries` 与 `rust-mobile-check`（Android/iOS `cargo check`）；`security.yml` 升级错峰周四自动开/更新/关闭 `chore/dependency-advisories` PR；`dev-preview.yml` 改 `workflow_run` 复用 `CI` `web-dist` 产物（已确认 `push da6ef82` 不再重复触发）。
  - **验收全绿**：`check:rust-boundaries`、13 个 YAML、`cargo check` + `clippy -D warnings`、`typecheck`、`vitest` 12/12（30/30）、`test:proxies`（Node/Python/Go）、双目标严格门禁与 **10/10 E2E 全绿**（`luker` Lite 5 模式 + `sillytavern` Lite 5 模式，全部 `0/0/0`、`justBash=true`）。
  - **云端 CI 成果与告警清零（`1f4def1`）**：`da6ef82` 云端 `Security`（`51925182301`）全绿、`CI`（`51925182207`）9/10 核心 Job 全绿（含首次 Android + iOS `rust-mobile-check` 双绿、`Fast Gates`、三 OS `Rust Shell Check`、双目标 `Web Matrix`、`VS Code VSIX`），且 `Dev Preview` `51925727782` 在 `CI` 失败后精准 `skipped`；随后按 `actionlint` 日志修复 7 个 workflow 遗留 `shellcheck` 告警并推送 `1f4def1`（`LOCAL = REMOTE`）。`Security 51925841133` 已全绿，`CI 51925841152` 已绿：`Fast Gates`、`Workflow Lint (actionlint)`、`Rust Mobile Check (ios)`、`Rust Shell Check (macos)`、`Web Matrix (SillyTavern)`（其余 job 在 GitHub 独立收尾中；为避免 `concurrency` 取消云端运行，本交接文档仅本地落盘未推送）。
- **`ST-pack-transfer`（已全绿闭环推送 `4c885a2`，`LOCAL = REMOTE`）**：
  - 修复 `index.js` 私有云备份误挂脱敏门禁 P0 bug（`W9`）、`src/ui/workbench-view.js:10581` `setActivePackage` 反向删除真 bug 及 `index.js:4538` `onActivePackage` 覆写多选（`S9`/`S9b`/`S13`）；
  - 对齐 5 项已确认现行契约的过时 E2E 断言（`stash` S9/S9b、`s1-remedies` D2/F1、`workbench-shell` E1/E2、`workbench` A5）；
  - 实测全绿：`npm run build && npm run build:offline`、`e2e:web` **552 / 552 通过（0 失败）**、`npm test` **215 passed | 2 skipped (217) / 2659 passed**、`verify:rules` **29 项 MUST 全过**（仅 1 项 SHOULD `docs-sync`）；已 rebase 远端 `0425c07` 并推送 `4c885a2`。

## 2026-12-26 — 续接交接：根治 CI `lan-http` 与 `subpath-https` E2E 隔离漏洞 + 分发合规核查（第 6 轮）

- **CI `51925841152` 排查**：`Fast Gates`、`Workflow Lint`、Android/iOS `rust-mobile-check`、三 OS `rust-tauri-check`、`Web Matrix (SillyTavern)` 全绿，仅 `Web Matrix (Luker Lite + Full) / build` 的 `lan-http` 失败（`vscode-vsix` 与 `Dev Preview 51926244488` 因此 `skipped`）。
- **两项 E2E 真因根治（`scripts/e2e-verify.mjs`）**：
  1. `lan-http` 竞态：`stCtx.saveSettingsDebounced()`（1s 防抖）在 `/api/settings/patch` 写入 `disabledExtensions` 后用未更新的旧内存对象覆写磁盘，导致重载后触发 `mock-ext/index.js` 双 404（`modulepreload` + `import()`）；现改为 `saveSettingsDebounced?.cancel?.()` + `await stCtx.saveSettings()`（SillyTavern 回退 `saveSettingsDebounced`）并同步更新内存与磁盘 + 回读校验。
  2. `subpath-https` 域名泄露：本地复现发现使用真实公网域 `https://jiozhaoyue.github.io` 导致 `sw.js` 泄露拉取线上旧版 SW（`ee043d0aa322` / `f89f960dca48` / `7a662a9408d7` 3 个 404）；改为 RFC 6761 保留域名 `https://pureluker-e2e.invalid` 彻底物理隔离。
- **本地复验**：`luker`（`subpath-https`/`root-http`/`lan-http`）与 `sillytavern`（`lan-http`）**4/4 PASS（`0/0/0`、`justBash=true`）**。
- **协议核查发现**：根目录 `LICENSE` 与 `apps/vscode-extension/LICENSE` 仅 17 行摘要且含 `or (at your option) any later version`，与 `package.json`/`Cargo.toml`/`README` 的 `AGPL-3.0-only` 冲突；且 `dist/web/` 尚无 `LICENSE` 全文与源码链接。待用户拍板修复。
- **云端 CI 验收与后续落地（第 7 轮）**：
  - `CI 51926917558`（`2a69423`）**10/10 全绿**、`Security 51926917461` 全绿；定位 `Dev Preview 51927400245` `stage-web-from-ci` 缺 `checkout` 导致 `gh run download` 报 `not a git repository`，已补 `--repo "$REPO"`。
  - 完成用户拍板的全部三项：① 根目录与 `apps/vscode-extension/` `LICENSE` 替换为完整未修改 34,523 字节 GNU AGPLv3 正文，统一 `AGPL-3.0-only`，新增 `THIRD_PARTY_NOTICES.txt` 并在 `pwa-sw.mjs` / `build-singlefile.mjs` / `generate-docs.mjs` / `vscode-vsix.yml` / `check-glue-budget.mjs` 闭环随附与强校验；② `git rm --cached proxy/python/__pycache__/app.cpython-314.pyc` 并更新 `.gitignore`；③ 新增 `packages/pureluker-cli/`（`@jiozhaoyue/pureluker`）、`scripts/update-distribution-manifests.mjs`（生成并校验 AUR / Homebrew / Scoop / WinGet / AltStore / Obtainium 共 10 份清单）、`.github/workflows/publish-registries.yml`（`npm` + `Open VSX` + `VS Code Marketplace`，排除 MS Store / Apple App Store / Google Play）、增强 `docker-compose.yml`（健康检查 + `--profile proxy`）并同步 `README*` / `RELEASING*` / `packaging/README.md` / `distribution-and-licensing.md`（含浏览器扩展/油猴专项评估）。
  - 本地全量验收全绿：`update-distribution-manifests --check`、`docker compose config`、YAML/JSON、`typecheck`、`scan-contracts`（492/504）、`build`（2412 文件 / 42.68 MB）、`build:singlefile`（Lite 12.26 MB / 2372 条目）、`check:glue -- --strict`、`vitest` 30/30、`test:proxies`、5 模式 E2E **5/5 PASS（0/0/0、`justBash=true`）**、`npm pack` 冒烟（18.6 MB / 2418 文件，含 `LICENSE` & `THIRD_PARTY_NOTICES.txt`）。
  - **补齐浏览器扩展与油猴 CI**：新增 `apps/browser-extension/`（MV3 轻量启动器 + 同源 `pure`/`host` 切换深色 Popup，零常驻 SW）、`scripts/build-browser-extras.mjs`（`esbuild` + `fflate`）、`.github/workflows/browser-ext.yml` 并接入 `ci.yml` 与 `release.yml`；实测产出 `userscript.user.js`（120.9 KB 未压缩）、`chromium.zip`（53.3 KB）、`firefox.zip`（53.4 KB）且无头 Chromium `--load-extension` + Popup DOM 冒烟 PASS，已推送 `6c2371d`（`CI 51928061042` 独立运行中）。
  - **紧急交接（第 8 轮，本地已落盘待下轮验绿推送）**：
    1. 完成全渠道图标像素级对标上游 Luker 治本（`scripts/generate-icons.py` 已执行并渲染 `icons-preview.png`、`scripts/check-icons.mjs` 已写并接 `ci.yml` / `package.json`；补齐桌面圆角透明角 `desktop-icon.png`、精确 `48/128/256`、PWA 拆分 `any`/`maskable`、Android 432×432 安全区前景与单色层、iOS Light/Dark/Tinted 1024×1024、HarmonyOS `app_icon`/`start_window_icon`、`apps/vscode-extension/icon.png`）；
    2. 完成单真源统一设置中心（`src/shim/host-settings.ts` + `src/settings/host-settings-ui.ts` + `scripts/build/host-settings-ui.mjs`，已通过 `typecheck`；复用既有 `pureluker.host_mode` 与 `pureluker_cors_proxy_*` 键，删除重复 `apps/browser-extension/popup.{html,css,js}`；油猴改 `GM_registerMenuCommand` + `allowedOrigins` 白名单 + `pureluker:settings-save` 双向同步，零手改 JS）；
    3. 按立即交接指令回收 `pl-handoff-verify2.service` 与 `pl-watch-6c2371d.service`，待下轮首步复核 `CI 51928061042` 并跑全量验绿后推送（详见 [HANDOFF.md](../../../HANDOFF.md)）。
