# PureLuker + ST 生态实时交接文档（2026-12-26 16:49 CST）

> **交接原因**：用户指示立即输出 TauriTavern 评估报告并收尾交接。
> **活跃后台任务 / 子代理**：已全部结束并清空（`pl-stpt-e2e.service` / `task-47` 已于交接时刻自然跑完退出，无需人工 kill）。
> **专题报告**：[ci-benchmark-and-tauritavern-eval.md](.trellis/research/ci-benchmark-and-tauritavern-eval.md)

---

## 一、各仓实时状态汇总

| 仓库 | 分支 / HEAD | 工作区 | 本轮已完成与实测结果 | 下轮首步接续 |
| :--- | :--- | :--- | :--- | :--- |
| **`PureLuker`** | `main` @ `6722ec3`（随后补交本 `HANDOFF.md` + `journal-1.md`） | 仅留历史追踪污染文件 `proxy/python/__pycache__/app.cpython-314.pyc` 未暂存 | 1. **全量校验绿灯**：`typecheck`、`scan-contracts`（`luker` 492/504、`sillytavern` 327/339）、`check:glue --strict`（双目标：`pureluker-shim.js` 64.7 KB、`luker` Lite 12.27 MB / 2377 条目、Full 29.32 MB、`sillytavern` Lite 8.48 MB / 556 条目）、`vitest`（12 文件 / 30 用例）、`test:proxies`（Node / Go / Python；Python 改无副作用 `ast.parse`）；<br>2. **双目标全矩阵无头 Chromium E2E 12/12 PASS**：`luker` Lite 5 模式 + `luker` Full 2 模式 + `sillytavern` Lite 5 模式（全部 `0 HTTP / 0 console / 0 exc`、`justBash=true`）；<br>3. **真实社区扩展 3 批共 14 个扩展流式 E2E 全绿**：`T0` 四扩展（2343f / 100.1 MB）、自家生态四扩展（`subpath-https` Range 分片，1719f / 31.5 MB）、工具六扩展（156f / 14.2 MB）；<br>4. **VS Code VSIX 复验打包通过**：2447 文件 / 22.86 MB（临时目录已清理）；<br>5. **Rust / CI 加固**：修复 `cargo clippy -- -D warnings` 检出的 `src-tauri/src/lib.rs:62` `manual_div_ceil`，并在 `.github/workflows/ci.yml` 补跑 `clippy`；`.github/workflows/vscode-vsix.yml` 切为 `npm ci` 锁定 `apps/vscode-extension/package-lock.json`（本地 `npm ci --dry-run` 通过）；13 个 workflow YAML、`node --check`、`shellcheck`、`release-meta --check-versions` 全过；<br>6. **重打包现状核实**：`dist/web/`（55 MB / 2440 文件）已运行上游双阶段打包（Webpack + Rollup WASM + Terser），`dist/web/_assets/` 含 63 个扁平 chunk + 933 个薄 facade + 19 个内置扩展 bundle，所有发布流水线均消费 `dist/web/`；但步骤 1 仍整拷上游 `public/`（未清理已被吸收的散落原文件） | 1. 核查 `6722ec3` 推送后的云端 `CI` / `Security` 运行状态；<br>2. 经用户确认后决定是否 `git rm --cached proxy/python/__pycache__/app.cpython-314.pyc` 并加入 `.gitignore`；<br>3. 可选：`dev-preview.yml` 改为 `workflow_run` 依赖 `CI`；清理 `dist/web/` 中已被打包吸收的冗余原文件 |
| **`ST-Vertex-PayGo`** (`fork/` & `jiozhaoyue-own/`) | `main` @ `a5fe732` | 干净，双仓已同步推送 | 修复 `scripts/e2e-neutral-bridge.mjs`（补齐 `/scripts/openai.js` 桩、DOM 控件、`eventSource.once` 及支持 Vertex Flex 的测试模型 `gemini-3.8-flash`）；`check:glue PASS` + `474 pass / 0 fail / 3 skip` + `test:e2e:neutral PASS`；`fork/`、`jiozhaoyue-own/`、`origin/main` 三方 SHA 一致：`a5fe732a711c6534d81192f70f5108b3d8201e18` | 无（已闭环） |
| **`ST-pack-transfer`** | `main` @ `dd0a83b` | **4 个已追踪未提交改动 + 4 个 `.gitignore` 忽略的 `/e2e/` 本地改动** | 1. **`npm test`**：215/217 passed（2659 passed / 23 skipped）；`test:local-cloud` 7/7、`test:luker-tt` 14/14、`check:kb`、`check:offline` 全绿；<br>2. **`verify:rules`**：修复 `docs/public/_data/kb/hosts.json` 缺失 `PureLuker (pl)` 条目（已跑 `npm run docs:kb`），29 项 MUST 全过（仅 1 项 SHOULD `docs-sync`）；<br>3. **`npm run e2e:web -- --no-build` 已自然跑完（`task-47` 退出码 1）**：**24 个 spec，断言 532 项：通过 521 / 失败 11**（跨宿主 4×4 矩阵 94/94、目标矩阵 69/69、大包 66 MB 吞吐 3016ms 等全绿）；<br>4. **4 项已修码待重建复验**（`node --check` 全过）：<br>   - `W9` / **P0 真 bug**（`index.js`）：`plain`/`full` 私有云备份误挂公开脱敏门禁 `preUploadGuard` → 已受 `requireSanitizedGuard = false` 门控并加固 `cloud-webdav.e2e.cjs` `W8` 断言；<br>   - `controls.e2e.cjs`：误点默认展开的 `#filename-toggle`；<br>   - `lan-transfer.e2e.cjs`：未先切 `data-lan-mode="legacy"`；<br>   - `offline-single-file.e2e.cjs` `O26`：`about:blank` 中止旧页字体请求后未清零 `rec`；<br>5. **剩余 7 项失败待下轮排查/修复**：<br>   - `S9` / `S13`（已定位真实多选反向删除 bug）：`src/ui/workbench-view.js:10581-10590` + `index.js:4538-4545`（点第二张包卡后 `onActivePackage -> setActivePackage(id)` 把刚加进 `activePkgs` 的 `id` 过滤删掉）；<br>   - `D2`（`s1-remedies.e2e.cjs`）：类目树行高度超过 48px；<br>   - `F1`（`s1-remedies.e2e.cjs`）：面板头孤儿 `?` 按钮或页头教程入口；<br>   - `E1` / `E2`（`workbench-shell.e2e.cjs`）：配额看板独立态渲染行数不符；<br>   - `A5`（`workbench.e2e.cjs`）：独立形态出现「从宿主拉取」入口 | 1. 修复 `src/ui/workbench-view.js:10581` + `index.js:4540` 的 `setActivePackage` 多选 bug；<br>2. 排查其余 5 项：`D2`、`F1`、`E1`、`E2`、`A5`（日志见 `task-47.log`）；<br>3. 执行 `npm run build && npm run build:offline`；<br>4. 复验全部失败过的 spec 至 532/532 全绿；<br>5. 精确暂存提交推送（含 `docs/public/_data/kb/hosts.json`、`index.js`、`tooling/local-cloud/webdav-server.cjs`、`src/core/app-version.generated.js` 等） |

---

## 二、关键日志锚点

- `ST-pack-transfer` 521/532 全量 E2E 日志：`/home/jiozhaoyue/.config/AGY Lab/gemini/agy-lab/brain/46f7d372-d51f-44d9-a11f-59682f1eed52/.system_generated/tasks/task-47.log`
- `PureLuker` 12/12 双目标 E2E 汇总：`/tmp/pl-e2e-luker-lite.json`、`/tmp/pl-e2e-luker-full.json`、`/tmp/pl-e2e-st-lite.json`
- `PureLuker` 14 个社区扩展 E2E 汇总：`/tmp/pl-comm-t0-root.json`、`/tmp/pl-comm-own-subpath.json`、`/tmp/pl-comm-util-root.json`
