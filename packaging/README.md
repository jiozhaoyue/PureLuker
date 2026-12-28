# PureLuker / PureTavern 全平台分发清单（`AGPL-3.0-only`）

本目录由单真源脚本 `scripts/update-distribution-manifests.mjs` 生成并受 CI 强制校验（共 49 份清单），覆盖全 Linux 发行版与跨平台开源分发渠道。

```bash
node scripts/update-distribution-manifests.mjs --check
node scripts/update-distribution-manifests.mjs --checksums SHA256SUMS.txt
```

## Linux 全发行版原生包与静态软件源

| 发行版 / 格式 | 文件 / 仓库位置 | 安装方式 |
| :--- | :--- | :--- |
| **通用安装脚本** | `scripts/install-linux.sh` | 下载后运行 `bash install-linux.sh --app pureluker --method auto` |
| **Debian / Ubuntu / Pop!_OS / Mint / Kali（`.deb` + APT 源）** | `packaging/debian/pureluker.sources` + `https://jiozhaoyue.github.io/pureluker-repo/apt` | APT 源安装或 `sudo apt install ./PureLuker_*_amd64.deb` |
| **Fedora / RHEL / Rocky / Alma / openSUSE（`.rpm` + DNF/Zypper 源 + COPR/OBS `.spec`）** | `packaging/rpm/{pureluker.repo,pureluker.spec,puretavern.spec}` + `https://jiozhaoyue.github.io/pureluker-repo/rpm` | DNF/Zypper 源安装或 `sudo dnf install ./PureLuker-*.rpm` |
| **Arch / CachyOS / Manjaro / EndeavourOS（`.pkg.tar.zst` + Pacman 源 + AUR）** | `packaging/aur/{pureluker-bin,puretavern-bin}/` + `https://jiozhaoyue.github.io/pureluker-repo/arch` | Pacman 源安装、`sudo pacman -U ./PureLuker-*.pkg.tar.zst` 或 `makepkg -si` |
| **Alpine / postmarketOS（`.apk` + `APKBUILD`）** | `packaging/alpine/APKBUILD` + Release `*-alpine-*.apk` | `sudo apk add --allow-untrusted ./PureLuker-*-alpine-*.apk` |
| **Flatpak / Flathub（`.flatpak` + AppStream）** | `packaging/flatpak/io.github.jiozhaoyue.{pureluker,puretavern}.{yml,metainfo.xml}` | `flatpak install --user ./PureLuker-*.flatpak` |
| **Snap（Ubuntu / Snapcraft）** | `packaging/snap/snapcraft.yaml` | `snapcraft` 构建安装 |
| **NixOS / Nix Flakes** | 根目录 `flake.nix` | `nix run github:jiozhaoyue/PureLuker` |
| **AppImage（通用便携）** | Release `*.AppImage` | `chmod +x PureLuker_*.AppImage && ./PureLuker_*.AppImage` |
| **Gentoo / Void / Slackware** | `packaging/{gentoo,void,slackware}/` | 对应 `ebuild` / XBPS `template` / `SlackBuild` |
| **通用便携 Tarball（`.tar.gz`）** | Release `*-linux-*.tar.gz` | 解压后运行 `./install.sh`（含 `uninstall.sh`） |

## 跨平台、移动端、容器与开发者渠道

| 渠道 | 文件位置 | 说明 |
| :--- | :--- | :--- |
| **npm CLI**（`@jiozhaoyue/pureluker`） | `packages/pureluker-cli/` | 双轨服务 `/` (PureLuker) 与 `/st/` (PureTavern)，支持 `--proxy` |
| **Open VSX + VS Code Marketplace** | `.github/workflows/publish-registries.yml` | 同一份 `.vsix` 同步发布 |
| **浏览器扩展 & 油猴脚本** | `apps/browser-extension/` + `releases/download/pre/PureLuker.user.js` | Chromium MV3 / Firefox MV3 / 稳定直链 `.user.js` |
| **Homebrew Tap & MacPorts** | `packaging/homebrew/` + `packaging/macports/Portfile` | macOS & Linuxbrew |
| **Scoop / WinGet / Chocolatey** | `packaging/{scoop,winget,chocolatey}/` | Windows 全渠道（含 PureLuker + PureTavern） |
| **AltStore / Obtainium / F-Droid / Termux** | `packaging/{altstore,obtainium,fdroid,termux}/` + `fastlane/` | iOS / Android 全渠道 |
| **Docker / GHCR / Podman Quadlet / Helm** | `Dockerfile`、`docker-compose.yml`、`packaging/{podman,helm}/` | 多架构 OCI 镜像与云原生部署 |
| **静态 Web 镜像站** | GitHub Pages / Vercel / Cloudflare Pages / Netlify | 零后端开箱即用 |
