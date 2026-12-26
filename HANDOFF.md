# PureLuker + ST 生态实时交接文档（2026-12-26 17:23 CST）

> **交接原因**：续接 `1f4def1` 交接并完成 CI 修复（`CI 51926917558` 10/10 全绿）、`Dev Preview` `--repo` 修复、AGPL-3.0-only 合规闭环、`pyc` 追踪清理与全量社区/开发者分发配置落地。
> **活跃后台任务 / 子代理**：无（待本轮推送后复核新云端 CI 与 `Dev Preview`）。
> **专题报告**：[distribution-and-licensing.md](.trellis/research/distribution-and-licensing.md) · [ci-benchmark-and-tauritavern-eval.md](.trellis/research/ci-benchmark-and-tauritavern-eval.md) · **分发清单**：[packaging/README.md](packaging/README.md) · **宿主契约**：[FrontendHostContract.md](docs/FrontendHostContract.md)

---

## 一、各仓实时状态汇总

| 仓库 | 分支 / HEAD | 工作区 | 本轮已完成与实测结果 | 下轮首步 / 待拍板 |
| :--- | :--- | :--- | :--- | :--- |
| **`PureLuker`** | `main`（本轮推送后更新 SHA） | 干净（`proxy/python/__pycache__/app.cpython-314.pyc` 已 `git rm --cached` 并忽略） | 1. **云端 `CI 51926917558`（`2a69423`）10/10 全绿** + `Security 51926917461` 全绿；定位 `Dev Preview 51927400245` `stage-web-from-ci` 缺 `checkout` 致 `gh run download` 报 `not a git repository`，已在 `dev-preview.yml` 补 `--repo "$REPO"`；<br>2. **AGPL-3.0-only 合规闭环**：根目录与 `apps/vscode-extension/` 替换为完整未修改 34,523 字节 GNU AGPLv3 正文；新增 `THIRD_PARTY_NOTICES.txt`；`pwa-sw.mjs` 自动向 `dist/web/` 写入 `LICENSE` 与含精确锁定 commit 的 `THIRD_PARTY_NOTICES.txt`；`build-singlefile.mjs`、`generate-docs.mjs`、`vscode-vsix.yml`、`check-glue-budget.mjs` 全链接入强校验；<br>3. **清理历史污染**：`git rm --cached proxy/python/__pycache__/app.cpython-314.pyc`，`.gitignore` 补 `__pycache__/`、`*.pyc` 及构建暂存路径；<br>4. **社区/开发者分发配置落地（排除 MS Store / Apple App Store / Google Play，保留 Open VSX + VS Code Marketplace）**：新增 `packages/pureluker-cli/`（`@jiozhaoyue/pureluker` 零依赖 CLI）、`scripts/update-distribution-manifests.mjs`（生成并校验 AUR / Homebrew / Scoop / WinGet / AltStore / Obtainium 共 10 份清单）、`.github/workflows/publish-registries.yml`（`npm` + `Open VSX` + `VS Code Marketplace`，按 secret 守卫）、增强 `docker-compose.yml`（健康检查 + `--profile proxy`）并同步 README/RELEASING；<br>5. **本地全量验收全绿**：`update-distribution-manifests --check`、`docker compose config`、YAML/JSON、`typecheck`、`scan-contracts`（492/504）、`build`（2412 文件 / 42.68 MB）、`build:singlefile`（Lite 12.26 MB / 2372 条目）、`check:glue -- --strict`、`vitest` 30/30、`test:proxies`、5 模式 E2E **5/5 PASS（0/0/0、`justBash=true`）**、`npm pack` 冒烟（18.6 MB / 2418 文件，含 `LICENSE` & `THIRD_PARTY_NOTICES.txt`） | 1. 复核本轮推送触发的新云端 CI 及 `workflow_run` 触发的 `Dev Preview` 部署终态；<br>2. 正式发布前在 GitHub Secrets 配置 `NPM_TOKEN` / `OVSX_PAT` / `VSCE_PAT`，并在发布后用 `node scripts/update-distribution-manifests.mjs --checksums SHA256SUMS.txt` 回填真实校验和 |
| **`ST-Vertex-PayGo`** (`fork/` & `jiozhaoyue-own/`) | `main` @ `a5fe732` | 干净，双仓已同步推送 | `check:glue PASS` + `474 pass / 0 fail / 3 skip` + `test:e2e:neutral PASS`；三方 SHA 一致 | 无（已闭环） |
| **`ST-pack-transfer`** | `main` @ `4c885a2`（`LOCAL = REMOTE`） | 干净（含本地被 `.gitignore` 忽略的 `/e2e/` 对齐修改） | 1. 修复 `index.js` 私有云备份误挂脱敏门禁 P0 bug（`W9`）；<br>2. 修复 `src/ui/workbench-view.js:10581` `setActivePackage` 反向删除真 bug 与 `index.js:4538` `onActivePackage` 覆写多选（`S9`/`S9b`/`S13`）；<br>3. 对齐 5 项过时 E2E 断言（`stash`/`s1-remedies`/`workbench-shell`/`workbench`）及 3 项先前修码 spec（`controls`/`lan-transfer`/`offline-single-file`）；<br>4. **全量验证全绿并推送**：`npm run build && npm run build:offline`、`e2e:web` **552 / 552 PASS（0 失败）**、`npm test` **215 passed | 2 skipped (217) / 2659 passed**、`verify:rules` **29 项 MUST 全过**（仅 1 项 SHOULD `docs-sync`）；已 rebase 远端 `0425c07` 并推送 `4c885a2` | 无（已闭环；可选 `npm run docs:update` / `docs:shots` 消除 SHOULD `docs-sync` 提示） |

---

## 二、关键日志锚点

- `ST-pack-transfer` 521/532 全量 E2E 日志：`/home/jiozhaoyue/.config/AGY Lab/gemini/agy-lab/brain/46f7d372-d51f-44d9-a11f-59682f1eed52/.system_generated/tasks/task-47.log`
- `PureLuker` 12/12 双目标 E2E 汇总：`/tmp/pl-e2e-luker-lite.json`、`/tmp/pl-e2e-luker-full.json`、`/tmp/pl-e2e-st-lite.json`
- `PureLuker` 14 个社区扩展 E2E 汇总：`/tmp/pl-comm-t0-root.json`、`/tmp/pl-comm-own-subpath.json`、`/tmp/pl-comm-util-root.json`
