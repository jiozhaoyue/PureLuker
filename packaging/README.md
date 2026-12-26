# PureLuker 社区与开发者分发清单（`AGPL-3.0-only`）

本目录维护社区包管理与开发者扩展市场分发渠道（含 `npm`、`Open VSX`、`VS Code Marketplace`、`AUR`、`Homebrew`、`Scoop`、`WinGet`、`AltStore`、`Obtainium`），**排除** Microsoft Store、Apple App Store、Google Play 等商业化应用商店。

所有清单均由单真源脚本生成与校验：

```bash
# 校验当前版本清单是否与 package.json / upstream.lock.json 一致
node scripts/update-distribution-manifests.mjs --check

# 发版后传入真实 SHA256SUMS.txt 填充校验和
node scripts/update-distribution-manifests.mjs --checksums SHA256SUMS.txt
```

| 渠道 | 文件位置 | 发布方式 | 所需凭据 / 说明 |
| :--- | :--- | :--- | :--- |
| **npm**（`@jiozhaoyue/pureluker`） | `packages/pureluker-cli/` | `.github/workflows/publish-registries.yml` | GitHub Secret `NPM_TOKEN`（支持 `--provenance`）；未配置时仅 `npm pack` 验包 |
| **Open VSX + VS Code Marketplace** | `.github/workflows/publish-registries.yml` | 复用同一份 `.vsix` 同步发布 `open-vsx.org` 与 `marketplace.visualstudio.com` | 分别配置 GitHub Secret `OVSX_PAT` 与 `VSCE_PAT`；未配置时跳过对应发布并保留产物 |
| **浏览器扩展 & 油猴**（Chromium / Firefox / Userscript） | `apps/browser-extension/` + `.github/workflows/browser-ext.yml` | 随 `ci.yml` 与 `release.yml` 自动产出 `.user.js`（未压缩可审计）、Chromium MV3 zip 与 Firefox MV3 zip | 含完整 `LICENSE` & `THIRD_PARTY_NOTICES.txt`；不含站点专属私有桥接代码 |
| **AUR**（`pureluker-bin`） | `packaging/aur/pureluker-bin/{PKGBUILD,.SRCINFO}` | 推送至 `ssh://aur@aur.archlinux.org/pureluker-bin.git` | 发版后先用 `--checksums` 填 SHA-256，安装至 `/usr/share/licenses/pureluker-bin/` |
| **Homebrew Tap**（Cask + `proxy/go` Formula） | `packaging/homebrew/{pureluker.rb,pureluker-proxy.rb}` | 推送至自建 `homebrew-tap` 仓 | `pureluker-proxy.rb` 须填源码 tarball SHA-256 |
| **Scoop Bucket** | `packaging/scoop/pureluker.json` | 推送至自建 Scoop bucket 仓 | 支持 `checkver` 与 `autoupdate` 对接 `SHA256SUMS.txt` |
| **WinGet**（社区开源仓库 `microsoft/winget-pkgs`） | `packaging/winget/jiozhaoyue.PureLuker*.yaml` | 提交 PR 至 `microsoft/winget-pkgs` | 非 Microsoft Store，无商业 DRM 包装；须填真实安装包 SHA-256 |
| **AltStore / SideStore**（iOS 侧载） | `packaging/altstore/altstore-source.json` | 托管至 GitHub Pages | 指向未签名侧载 `.ipa` 与源码仓 |
| **Obtainium**（Android 开源追踪） | `packaging/obtainium/pureluker-obtainium.json` | 用户直接导入 JSON | 追踪 GitHub Release `android-arm64.apk` |
| **Docker / Self-Host** | `docker-compose.yml` / `docker-compose.dev.yml` | `docker compose up -d` | 可用 `--profile proxy` 同步启无状态 CORS 代理 |

> 合规前置：每次发布均自动随附完整未修改 GNU AGPLv3 正文 `LICENSE`（34,523 字节）与 `THIRD_PARTY_NOTICES.txt`（含精确上游锁定 commit 与源码仓 URL），由 `scripts/check-glue-budget.mjs` 强制门禁校验。
