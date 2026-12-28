# 安装包与全平台分发渠道

PureLuker 与 PureTavern（`/st/`）均采用 `AGPL-3.0-only` 开源协议，提供覆盖主流与小众 Linux 发行版、macOS、Windows、Android、iOS、浏览器扩展、CLI 与容器的全套安装渠道。

## Linux 通用安装脚本

自动检测当前发行版与 CPU 架构（`x86_64` / `aarch64`），优先选用原生包格式：

```bash
curl -fsSL -m 15 --speed-limit 102400 --speed-time 15 -o install-linux.sh https://raw.githubusercontent.com/jiozhaoyue/PureLuker/main/scripts/install-linux.sh
bash install-linux.sh --app pureluker --method auto
```

## Linux 静态官方软件源（APT / RPM / Pacman）

托管于 `https://jiozhaoyue.github.io/pureluker-repo`：

- **Debian / Ubuntu / Pop!_OS / Mint / Kali（APT）**：将 `packaging/debian/pureluker.sources` 放入 `/etc/apt/sources.list.d/`，执行 `sudo apt update && sudo apt install pureluker`。
- **Fedora / RHEL / Rocky / Alma / openSUSE（DNF / Zypper）**：将 `packaging/rpm/pureluker.repo` 放入 `/etc/yum.repos.d/`（或 `/etc/zypp/repos.d/`），执行 `sudo dnf install pureluker`。
- **Arch Linux / CachyOS / Manjaro（Pacman）**：在 `/etc/pacman.conf` 添加 `[pureluker]` 源（`Server = https://jiozhaoyue.github.io/pureluker-repo/arch/$arch`），或直接安装 Release 中的 `.pkg.tar.zst`。

## 全部支持的 Linux 发行版与打包格式

- **Debian / Ubuntu**：原生 `.deb`（amd64 / arm64）+ APT 静态源
- **Fedora / RHEL / openSUSE**：原生 `.rpm`（x86_64 / aarch64）+ DNF/Zypper 静态源 + COPR/OBS `.spec`
- **Arch / CachyOS / Manjaro**：原生 `.pkg.tar.zst`（x86_64 / aarch64）+ Pacman 静态源 + AUR `PKGBUILD`（`pureluker-bin` & `puretavern-bin`）
- **Alpine / postmarketOS**：原生 `.apk`（x86_64 / aarch64）+ `APKBUILD`
- **Flatpak / Flathub**：单文件离线 `.flatpak`（x86_64 / aarch64）+ AppStream `metainfo.xml`
- **Snap**：`packaging/snap/snapcraft.yaml`
- **NixOS / Nix Flakes**：根目录 `flake.nix`（`nix run github:jiozhaoyue/PureLuker`）
- **AppImage**：通用便携 `.AppImage`（amd64 / aarch64）
- **Gentoo / Void / Slackware**：分别提供 `ebuild`、XBPS `template` 与 `SlackBuild` 配方
- **通用便携压缩包**：`*-linux-{x86_64,aarch64}.tar.gz`（含 `install.sh` / `uninstall.sh`）

## 其他平台与分发渠道

- **Web 静态托管**：GitHub Pages（`/` 与 `/st/`）、Vercel、Cloudflare Pages、Netlify
- **macOS**：Homebrew Tap（`jiozhaoyue/tap`）、MacPorts `Portfile`、原生 `.dmg`
- **Windows**：Scoop Bucket（`jiozhaoyue/scoop-bucket`）、WinGet、Chocolatey、原生 NSIS `.exe`
- **Android / iOS / 鸿蒙**：APK/IPA、Obtainium、AltStore/SideStore、F-Droid/IzzyOnDroid + Fastlane、Termux、HarmonyOS
- **开发者与容器**：npm（`@jiozhaoyue/pureluker` 双轨 `/` + `/st/`）、Open VSX / VS Code `.vsix`、Chromium/Firefox 扩展、油猴稳定直链、GHCR Docker、Podman Quadlet、Helm Chart
