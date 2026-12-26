# PureLuker 发版规则（RELEASING）

[English](./RELEASING.md) | **简体中文**

本仓库坚持 **零 `dist/` 入库、零上游源码入库、纯胶水 + CI 出包**。

## 一、单轴三档版本模型（对齐 Luker）

PureLuker 自身沿唯一 SemVer 主轴推进（`package.json`、`src-tauri/tauri.conf.json`、`src-tauri/Cargo.toml`），上游版本由 `upstream.lock.json` 锁定并写入 Release 标题、正文与 Docker OCI labels，不拼进 git tag：

| 档位 | 触发方式 | Git Tag | GitHub Release | Docker 标签（`ghcr.io/jiozhaoyue/pureluker`） | 适用场景 |
| --- | --- | --- | --- | --- | --- |
| **正式版（Stable）** | 推送 `vX.Y.Z` | `v0.2.0` | 正式 Release（`latest`） | `:0.2.0`、`:latest`、`:sha-<short>` | 日常稳定使用、全端下载 |
| **预览版（Prerelease）** | 推送 `vX.Y.Z-{alpha,beta,rc}.N` | `v0.1.0-rc.2` | 标记 `Prerelease` | `:0.1.0-rc.2`、`:rc`/`:beta`/`:alpha`、`:sha-<short>` | 尝鲜验证、不覆盖 `:latest` |
| **开发版（Dev）** | 推送 `main` 分支 | 无 Release | **不创建 Release** | `:dev`、`:sha-<short>` | GitHub Pages 实时预览 |

## 二、版本号与 CHANGELOG 强校验

打 Tag 前 CI `prepare` 阶段硬校验（任一不一致直接阻断发布）：
1. Git Tag（去掉 `v`）、`package.json`、`src-tauri/tauri.conf.json`、`src-tauri/Cargo.toml` 四处版本号完全一致。
2. `CHANGELOG.md` 中存在非空的 `## v<version> (YYYY-MM-DD)` 章节（由 `.github/scripts/release-notes.sh` 自动提取）。

本地自检命令：

```bash
node .github/scripts/release-meta.mjs --check-versions
bash .github/scripts/release-notes.sh v0.1.0-rc.2
npm run verify
```

## 三、Release 产物矩阵（统一由 `release.yml` 编排）

- **Web/PWA + Docs**：`PureLuker-<ver>-web.zip`
- **单体 HTML（双 Flavor）**：
  - Lite（默认，≤ 18 MB）：`PureLuker-<ver>-singlefile-lite.html`
  - Full（离线全量归档，≤ 65 MB）：`PureLuker-<ver>-singlefile-full.html`
- **Docker（原生 `linux/amd64` + `linux/arm64` digest 合并）**：`ghcr.io/jiozhaoyue/pureluker:<ver>`
- **统一全栈 Tauri 2 薄壳（共享单一 Rust 桥，无内置 Node）**：
  - 桌面端（6 组合）：Windows（`x64` / `arm64`）、macOS（`arm64` / `x64`）、Linux（`x64` / `arm64`）
  - Android：`PureLuker-<ver>-android-arm64.apk`
  - iOS（未签名侧载 IPA）：`PureLuker-<ver>-ios-unsigned.ipa`
- **扩展与鸿蒙薄壳**：VS Code `PureLuker-<ver>.vsix`、浏览器扩展与油猴（`PureLuker-<ver>-userscript.user.js`、`PureLuker-<ver>-browser-ext-chromium.zip`、`PureLuker-<ver>-browser-ext-firefox.zip`）、HarmonyOS NEXT `PureLuker-<ver>-harmony-staged-src.tar.gz`（有 DevEco CLI 时产出未签名 `.hap`）
- **完整性校验与构建溯源**：`SHA256SUMS.txt` + GitHub SLSA Build Provenance Attestations（`gh attestation verify <file> --repo jiozhaoyue/PureLuker`）
- **社区与开发者市场分发**：见 [packaging/README.md](./packaging/README.md) 与 `.github/workflows/publish-registries.yml`（覆盖 `npm`、`Open VSX`、`VS Code Marketplace` 及包管理清单；排除 Microsoft Store / Apple App Store / Google Play 等商业应用商店）。

## 四、上游同步与多目标解耦

- **Luker 主线**独享 `ci.yml` 与 `dev-preview.yml`（Pages + Docker `:dev`），不被副目标拖红。
- **SillyTavern（`/st/`）**拆入独立 `sillytavern.yml` 验证。
- **`sync-upstream.yml`** 自动在临时状态验证上游更新：**全绿直接免审推入 `main`**；验红时保持 `main` 不动并创建/更新告警 Issue。

> **重要提醒（浏览器扩展）**
> 配合 **第三方浏览器扩展** 使用时，**必须运行在纯前端 + 真实浏览器中**（本地静态服 / Docker 静态版 / GitHub Pages / Cloudflare Pages）。桌面与移动端 WebView 无法加载浏览器扩展。
