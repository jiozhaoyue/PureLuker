# PureLuker 实时交接文档（2026-12-26 17:31 CST）

> **交接原因**：用户指令「立刻交接了，下个会话做，任务不断」。
> **活跃后台任务 / 子代理**：已全部停止并清空（`pl-handoff-verify2.service` 与 `pl-watch-6c2371d.service` 均已回收；云端 `CI 51928061042` 在 GitHub 独立运行，故本轮未推送避免触发 `concurrency` 取消）。
> **专题报告**：[distribution-and-licensing.md](.trellis/research/distribution-and-licensing.md) · [ci-benchmark-and-tauritavern-eval.md](.trellis/research/ci-benchmark-and-tauritavern-eval.md) · **分发清单**：[packaging/README.md](packaging/README.md) · **宿主契约**：[FrontendHostContract.md](docs/FrontendHostContract.md) · **图标对比预览**：[icons-preview.png](file:///home/jiozhaoyue/.config/AGY%20Lab/gemini/agy-lab/brain/682b9c14-2fb8-4955-821c-626885ad13bc/icons-preview.png)

---

## 一、已推送并验绿的提交（Git 远端基线 `6c2371d`）

| 提交 | 核心改动 | 验收证据 |
| :--- | :--- | :--- |
| **`2a69423`** | 根治 `scripts/e2e-verify.mjs` 两项真因：① `lan-http` `saveSettingsDebounced()`（1s 防抖）覆写 `disabledExtensions` 竞态；② `subpath-https` 虚拟域改用 RFC 6761 `https://pureluker-e2e.invalid` 隔离线上 Pages SW 泄露 | 云端 **`CI 51926917558` 10/10 全绿**、`Security 51926917461` 全绿 |
| **`30416d0`** | 1. **AGPL-3.0-only 合规闭环**：根目录与 `apps/vscode-extension/` 替换为完整 34,523 字节 GNU AGPLv3 正文；新增 `THIRD_PARTY_NOTICES.txt`；`pwa-sw.mjs` / `build-singlefile.mjs` / `generate-docs.mjs` / `vscode-vsix.yml` / `check-glue-budget.mjs` 自动注入与强校验；<br>2. **清理污染**：`git rm --cached proxy/python/__pycache__/app.cpython-314.pyc` + `.gitignore`；<br>3. **修复 `dev-preview.yml`**：`stage-web-from-ci` 补 `--repo "$REPO"`；<br>4. **社区与开发者分发配置**（保留 `npm` / `Open VSX` / `VS Code Marketplace`，排除 MS Store / Apple App Store / Google Play）：`packages/pureluker-cli/`、`scripts/update-distribution-manifests.mjs`（AUR / Homebrew / Scoop / WinGet / AltStore / Obtainium 共 10 份清单）、`.github/workflows/publish-registries.yml`、增强 `docker-compose.yml` | 本地全量绿灯（`typecheck`、`scan-contracts` 492/504、`build`、`build:singlefile` Lite 12.26 MB、`check:glue -- --strict`、`vitest` 30/30、`test:proxies`、5 模式 E2E 5/5 PASS、`npm pack` 18.6 MB / 2418 文件含 7/7 关键合规文件、`CLI` `/LICENSE` 200 & `/../../package.json` 403） |
| **`6c2371d`** | **浏览器扩展 & 油猴首版 CI**：`apps/browser-extension/`、`scripts/build-browser-extras.mjs`（`esbuild` + `fflate`）、`.github/workflows/browser-ext.yml`，接入 `ci.yml`（新增 `Browser Ext & Userscript Check`）与 `release.yml` | 本地 `build:browser-extras` + 无头 Chromium `--load-extension` 冒烟 PASS（userscript 120.9 KB / chromium 53.3 KB / firefox 53.4 KB）；云端 `CI 51928061042` 独立运行中（交接前 `Workflow Lint`、`Fast Gates`、`Web Matrix (SillyTavern)` 已绿） |

---

## 二、本地已落盘待验收/待提交（第 8 轮，**未推送**）

### A. 全渠道图标像素级对标上游 Luker 治本
- **审计真相**：`assets/icons/logo*.png` 与 `apple-icon-512x512.png` 与上游 `.upstream/public/img/*` SHA-256 逐字节一致（纯白/纯黑环 + 透明剪影母版；`apple-icon-*` 为 `rgb(28,31,38)→(17,19,24)` 深色底板 + 78% 白环）；但此前全渠道存在 7 处错位/缺失（桌面端误用直角黑框、Android 缺 432×432 安全区前景与单色层、iOS 缺 Light/Dark/Tinted 三套、HarmonyOS 零图标、VS Code `icon: null`、浏览器扩展尺寸错位、`src-tauri/icons/128x128.png` 实为 144×144、PWA 混用 `any maskable`）。
- **已落盘文件**：
  - `scripts/generate-icons.py`（**已执行成功**，产出全套精确尺寸图标并渲染对比预览图）
  - `scripts/check-icons.mjs`（**像素级硬门禁**，已接入 `package.json` `"check:icons"` 与 `.github/workflows/ci.yml` `Fast Gates`）
  - `assets/icons/{desktop-icon,icon-256,icon-128,icon-48,maskable-192x192,maskable-512x512,android-foreground-432,android-monochrome-432,ios-light-1024,ios-dark-1024,ios-tinted-1024,harmony-app-icon,harmony-start-window-icon}.png`
  - `src-tauri/icons/{32x32,128x128,128x128@2x}.png`（修正为精确 32 / 128 / 256）
  - `apps/vscode-extension/icon.png` + `apps/vscode-extension/package.json`（`"icon": "icon.png"`）
  - `apps/harmony/entry/src/main/resources/base/media/{app_icon,start_window_icon}.png` + `module.json5` 补 `abilities` 绑定
  - `scripts/build/pwa-sw.mjs`（拷贝 `maskable-*` 并拆分 `manifest.json` 为独立 `purpose: "any"` 与 `purpose: "maskable"`）
  - `.github/workflows/_desktop.yml`（改用 `assets/icons/desktop-icon.png` 圆角透明角剪影）
  - `.github/workflows/_mobile-tauri.yml`（Android 注入 432×432 安全区前景 + 单色层 + `#15171A` 背景；iOS 注入 Light/Dark/Tinted 1024×1024 + `Contents.json`）

### B. 单真源统一设置中心（Web / PWA / 桌面 / 移动 / 鸿蒙 / VS Code / 扩展 / 油猴共享同一份 UI）
- **已落盘文件**：
  - `src/shim/host-settings.ts`（统一 Schema，复用既有 `pureluker.host_mode`、`pureluker_cors_proxy_url`、`pureluker_cors_proxy_key` + `pureluker.host_settings`）
  - `src/settings/host-settings-ui.ts`（深色主题 UI 逻辑，**已修复** `extApi?.tabs?.update?.(...)` 并通过 `npm run typecheck`）
  - `scripts/build/host-settings-ui.mjs`（输出无内联脚本、MV3 CSP 安全的 `pureluker-settings.html` + `pureluker-settings.js`）
  - `scripts/build.mjs`（接入产出 `dist/web/pureluker-settings.{html,js}`）
  - `scripts/build-browser-extras.mjs`（复用同一份统一设置页作为扩展 `popup.html` + 精确 `icon-48/128.png`；油猴改用 `@match http(s)://*/*` + `allowedOrigins` 白名单 + `GM_registerMenuCommand` 一键启停站点/打开统一设置中心 + `pureluker:settings-save` 双向同步，**零手改 JS**）
  - 已删除重复文件：`apps/browser-extension/popup.{html,css,js}`
  - 已同步更新：`.github/workflows/browser-ext.yml`、`apps/browser-extension/README.md`、`.trellis/research/distribution-and-licensing.md`

---

## 三、下个会话首步（按顺序直接跑）

1. **先复核云端 `CI 51928061042` 终态**（`gh run view 51928061042 --repo jiozhaoyue/PureLuker`）。
2. **完成本地未提交改动的全量验绿**（因用户紧急交接，上一轮 `pl-handoff-verify2.service` 已在 `build` 阶段主动取消）：
   ```bash
   npm run typecheck && npm run build && npm run build:singlefile && npm run build:browser-extras && npm run check:icons && npm run check:glue -- --strict && npm test && node scripts/e2e-verify.mjs --target=luker --modes=subpath-https,root-http,lan-http,singlefile-http,singlefile-file
   ```
   另补：无头 Chromium `--load-extension` 冒烟验证新统一 `popup.html` 渲染 `pl-allowed-origins`、`node --check dist/PureLuker-*-userscript.user.js`，并顺手核查 `scripts/update-distribution-manifests.mjs` 是否需更新 AUR/AltStore 图标路径（目前仍引用 `apple-icon-512x512.png`，可按需切到 `desktop-icon.png` / `ios-light-1024.png`）。
3. **提交推送**，盯完新云端 CI（**11/11**）与 `workflow_run` 触发的 `Dev Preview`（验证 `--repo "$REPO"` 修复生效，Pages + Docker `:dev` 部署全绿）。
4. **待用户可选后续**：在 GitHub Secrets 配 `NPM_TOKEN` / `OVSX_PAT` / `VSCE_PAT` 后正式发版，并用 `node scripts/update-distribution-manifests.mjs --checksums SHA256SUMS.txt` 回填真实 SHA-256。
