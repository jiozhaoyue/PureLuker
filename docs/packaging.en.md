# Packages & Distribution Channels

PureLuker and PureTavern (`/st/`) are licensed under `AGPL-3.0-only` and distributed across all major and niche Linux distributions, desktop/mobile package managers, browser stores, CLI registries, and container platforms.

## Universal Linux Installer

```bash
curl -fsSL -m 15 --speed-limit 102400 --speed-time 15 -o install-linux.sh https://raw.githubusercontent.com/jiozhaoyue/PureLuker/main/scripts/install-linux.sh
bash install-linux.sh --app pureluker --method auto
```

## Self-Hosted Linux Package Repositories (APT / RPM / Pacman)

Hosted at `https://jiozhaoyue.github.io/pureluker-repo`:

- **Debian / Ubuntu / Pop!_OS / Mint / Kali (APT)**: Install `packaging/debian/pureluker.sources` into `/etc/apt/sources.list.d/`, then `sudo apt update && sudo apt install pureluker`.
- **Fedora / RHEL / Rocky / Alma / openSUSE (DNF / Zypper)**: Install `packaging/rpm/pureluker.repo` into `/etc/yum.repos.d/` (or `/etc/zypp/repos.d/`), then `sudo dnf install pureluker`.
- **Arch Linux / CachyOS / Manjaro (Pacman)**: Add `[pureluker]` with `Server = https://jiozhaoyue.github.io/pureluker-repo/arch/$arch` to `/etc/pacman.conf`, or install `.pkg.tar.zst` directly from Releases.

## Full Linux & Cross-Platform Coverage

- **Linux Native Formats**: `.deb`, `.rpm` (+ COPR/OBS `.spec`), Arch `.pkg.tar.zst` (+ AUR `PKGBUILD`), Alpine `.apk` (+ `APKBUILD`), Flatpak `.flatpak` (+ AppStream metainfo), Snap `snapcraft.yaml`, NixOS `flake.nix`, AppImage, Gentoo `ebuild`, Void XBPS `template`, Slackware `SlackBuild`, and portable `.tar.gz` with `install.sh`.
- **macOS / Windows**: Homebrew Tap (`jiozhaoyue/tap`), MacPorts, Scoop Bucket (`jiozhaoyue/scoop-bucket`), WinGet, Chocolatey, native `.dmg` & NSIS `.exe`.
- **Mobile & Browser**: Android APK (Obtainium, F-Droid/IzzyOnDroid + Fastlane), iOS unsigned IPA (AltStore/SideStore dual-app source), Termux CLI, Chromium/Firefox MV3 extensions, stable userscript URL.
- **CLI & Cloud-Native**: npm (`@jiozhaoyue/pureluker` dual-track `/` + `/st/`), Open VSX / VS Code `.vsix`, GHCR multi-arch Docker image, Podman Quadlet, Kubernetes Helm Chart, and static mirrors (GitHub Pages, Vercel, Cloudflare Pages, Netlify).
