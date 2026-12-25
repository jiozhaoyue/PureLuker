# PureLuker 发版规则（RELEASING）

[English](./RELEASING.md) | **简体中文**

本仓库坚持 **零 `dist/` 入库、零上游源码入库、纯胶水 + CI 出包**。

## 一、三轨版本策略

| 轨道 | 触发方式 | Git Tag | GitHub Release | Docker 标签（`ghcr.io/jiozhaoyue/pureluker`） | 适用场景 |
| --- | --- | --- | --- | --- | --- |
| **正式版（Stable）** | 推送 `vX.Y.Z` | `v0.1.0` | 正式 Release（`latest`） | `:0.1.0`、`:latest` | 日常稳定使用、全端下载 |
| **预览版（Prerelease）** | 推送 `vX.Y.Z-{alpha,beta,rc}.N` | `v0.1.0-rc.1` | 标记 `Prerelease` | `:0.1.0-rc.1`、`:alpha`/`:beta`/`:rc` | 尝鲜验证、不覆盖 `:latest` |
| **开发版（Dev / 源码部署）** | 推送 `main` 分支 | 无 Release | **不创建 Release** | `:dev`、`:sha-<commit>` | GitHub Pages 实时预览 + 源码直启 |

## 二、版本号强一致要求

打 Tag 前必须确保以下三处版本号完全一致（CI `prepare` 阶段硬校验，不一致直接阻断发布）：
1. Git Tag（去掉前缀 `v`，如 `0.1.0`）
2. `package.json` → `version`
3. `src-tauri/tauri.conf.json` → `version`（及 `src-tauri/Cargo.toml` → `version` 保持同步）

## 三、标准发版步骤

```bash
# 1. 更新版本号并提交
git add package.json src-tauri/tauri.conf.json src-tauri/Cargo.toml
git commit -m "chore(release): bump version to 0.1.0"

# 2. 本地全量验证
npm run verify

# 3. 推送分支与 SemVer Tag 触发 release.yml
git push origin main
git tag -a v0.1.0 -m "PureLuker v0.1.0"
git push origin v0.1.0
```

预览版示例：`v0.1.0-rc.1` / `v0.1.0-beta.1` / `v0.1.0-alpha.1`。

## 四、Release 产物矩阵（对标上游 Luker）

- **Web/PWA + Docs**：`PureLuker-<ver>-web.zip`
- **全量动态单体 HTML**：`PureLuker-<ver>-singlefile.html`
- **Docker（多架构 `linux/amd64` + `linux/arm64`）**：`ghcr.io/jiozhaoyue/pureluker:<ver>`
- **桌面版（Tauri 2 纯静态薄壳，无内置 Node）**：
  - Windows：`x64`（`.exe` / `.msi`）
  - macOS：`arm64` + `x64`（`.dmg`）
  - Linux：`x64`（`.AppImage` / `.deb` / `.rpm`）
- **Android APK（Tauri 2 纯静态薄壳，无内置 Node）**：`PureLuker-<ver>-android-arm64.apk`
- **完整性校验与构建溯源**：`SHA256SUMS.txt` + GitHub Artifact Attestations（`gh attestation verify <file> --repo jiozhaoyue/PureLuker`）

> **重要提醒（AIStudioBridge / ASB）**
> 想要配合 **AIStudioBridge（ASB）** 使用时，**必须运行在纯前端 + 真实浏览器中**（本地静态服 / Docker 静态版 / GitHub Pages / Cloudflare Pages）。桌面版（Tauri）与 Android APK 的 WebView 无法加载浏览器扩展，ASB 对桌面版和 APK 无效。

## 五、回滚策略

- 发现严重问题时，在 GitHub Releases 删除或标记问题 Release，将 Docker `:latest` 指向前一稳定版本 Tag 重新打标推送，并发布修复补丁版本（如 `v0.1.1`），不强推覆盖已发布的正式 Tag。
