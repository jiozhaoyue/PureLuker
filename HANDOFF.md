# PureLuker + ST 生态实时交接文档（2026-12-26 17:16 CST）

> **交接原因**：续接 `1f4def1` 交接并根治云端 CI `51925841152` 失败 + 完成分发渠道与协议合规核查。
> **活跃后台任务 / 子代理**：无（临时诊断包已清理）。
> **专题报告**：[ci-benchmark-and-tauritavern-eval.md](.trellis/research/ci-benchmark-and-tauritavern-eval.md) · **宿主契约**：[FrontendHostContract.md](docs/FrontendHostContract.md)

---

## 一、各仓实时状态汇总

| 仓库 | 分支 / HEAD | 工作区 | 本轮已完成与实测结果 | 下轮首步 / 待拍板 |
| :--- | :--- | :--- | :--- | :--- |
| **`PureLuker`** | `main`（本轮推送后更新 SHA） | 仅留未暂存历史追踪文件 `proxy/python/__pycache__/app.cpython-314.pyc` | 1. **云端 `CI 51925841152` 排查**：仅 `Web Matrix (Luker Lite + Full) / build` 的 `lan-http` 失败（其余 8 job 全绿，`vscode-vsix` 与 `Dev Preview 51926244488` 因此跳过）；<br>2. **根治两项 E2E 真因（`scripts/e2e-verify.mjs`）**：① `lan-http` 中 `stCtx.saveSettingsDebounced()`（1s 防抖）在 `/api/settings/patch` 后用旧内存 `extensionSettings` 覆盖 `disabledExtensions`，改用 `saveSettingsDebounced?.cancel?.()` + `await stCtx.saveSettings()`（ST 回退 `saveSettingsDebounced`）并双写内存/磁盘 + 回读校验；② 复现发现 `subpath-https` 虚拟域用真实公网 `jiozhaoyue.github.io` 导致 `sw.js` 泄露拉取线上旧版 SW（3 个旧 hash 404），改为 RFC 6761 保留域名 `https://pureluker-e2e.invalid`；<br>3. **本地复验 4/4 PASS**：`luker`（`subpath-https`/`root-http`/`lan-http`）+ `sillytavern`（`lan-http`）均 `0/0/0`、`justBash=true`；<br>4. **协议核查发现隐患**：根目录 `LICENSE` 与 `apps/vscode-extension/LICENSE` 仅 17 行摘要且含 `any later version` 措辞，与 `package.json`/`Cargo.toml`/`README` 的 `AGPL-3.0-only` 冲突；且 `dist/web/` 未随附完整 AGPL-3.0 全文与源码链接 | 1. 复核本轮推送触发的新云端 CI 及随后的 `Dev Preview` 部署；<br>2. 待拍板：① 是否将 `LICENSE` 补全为完整 34 KB AGPL-3.0 正文并统一 `AGPL-3.0-only`/`-or-later` + 构建自动带入产物；② 是否 `git rm --cached proxy/python/__pycache__/app.cpython-314.pyc`；③ 下一步扩展哪类分发渠道（如 npm / AUR / Homebrew / WinGet / Scoop / Open VSX / F-Droid / Flathub） |
| **`ST-Vertex-PayGo`** (`fork/` & `jiozhaoyue-own/`) | `main` @ `a5fe732` | 干净，双仓已同步推送 | `check:glue PASS` + `474 pass / 0 fail / 3 skip` + `test:e2e:neutral PASS`；三方 SHA 一致 | 无（已闭环） |
| **`ST-pack-transfer`** | `main` @ `4c885a2`（`LOCAL = REMOTE`） | 干净（含本地被 `.gitignore` 忽略的 `/e2e/` 对齐修改） | 1. 修复 `index.js` 私有云备份误挂脱敏门禁 P0 bug（`W9`）；<br>2. 修复 `src/ui/workbench-view.js:10581` `setActivePackage` 反向删除真 bug 与 `index.js:4538` `onActivePackage` 覆写多选（`S9`/`S9b`/`S13`）；<br>3. 对齐 5 项过时 E2E 断言（`stash`/`s1-remedies`/`workbench-shell`/`workbench`）及 3 项先前修码 spec（`controls`/`lan-transfer`/`offline-single-file`）；<br>4. **全量验证全绿并推送**：`npm run build && npm run build:offline`、`e2e:web` **552 / 552 PASS（0 失败）**、`npm test` **215 passed | 2 skipped (217) / 2659 passed**、`verify:rules` **29 项 MUST 全过**（仅 1 项 SHOULD `docs-sync`）；已 rebase 远端 `0425c07` 并推送 `4c885a2` | 无（已闭环；可选 `npm run docs:update` / `docs:shots` 消除 SHOULD `docs-sync` 提示） |

---

## 二、关键日志锚点

- `ST-pack-transfer` 521/532 全量 E2E 日志：`/home/jiozhaoyue/.config/AGY Lab/gemini/agy-lab/brain/46f7d372-d51f-44d9-a11f-59682f1eed52/.system_generated/tasks/task-47.log`
- `PureLuker` 12/12 双目标 E2E 汇总：`/tmp/pl-e2e-luker-lite.json`、`/tmp/pl-e2e-luker-full.json`、`/tmp/pl-e2e-st-lite.json`
- `PureLuker` 14 个社区扩展 E2E 汇总：`/tmp/pl-comm-t0-root.json`、`/tmp/pl-comm-own-subpath.json`、`/tmp/pl-comm-util-root.json`
