# Changelog

All notable changes to PureLuker are documented here. Each release tag (`vX.Y.Z` or `vX.Y.Z-{alpha,beta,rc}.N`) must have a matching `## v<version> (YYYY-MM-DD)` section before tagging.

## v0.1.0-rc.4 (2026-12-28)

### Highlights
- **Full Linux Packaging & Distribution Channels**: Added `.deb`/APT, `.rpm`/DNF/Zypper, Arch `.pkg.tar.zst`/AUR, Alpine `.apk`/`APKBUILD`, Flatpak/AppStream, Snap, NixOS `flake.nix`, Gentoo/Void/Slackware recipes, portable `.tar.gz`, universal `install-linux.sh`, and dual-track `pureluker-cli` (`/` + `/st/`).
- **Browser Runtime & Transfer Fixes**:
  - Fixed Node `stream` (`unpipe`, ES5-callable constructors, flowing-mode `_read()` pump, prototype `_transform`/`_flush`), `fs.Stats` export, and `zlib` CRC32/uncompressed-size streaming for real 100 MB+ SillyTavern/Luker backup ZIP restore & export.
  - Fixed `XMLHttpRequest.prototype.send` in `src/shim/entry.ts` to pass `nativeFetch` fallback so third-party extension static assets (`$.get`) load cleanly without `Uncaught [object Object]`.

## v0.1.0-rc.3 (2026-12-26)

### Highlights

- Disabled default first-run probe of local SD WebUI (`localhost:7860`) by appending `stable-diffusion` to `extension_settings.disabledExtensions` only on fresh `default-user/settings.json` seed, eliminating startup `ERR_CONNECTION_REFUSED` console errors.
- Added declarative `brandLinks` (`exact` + prefix-preserving `prefixes`) across targets so GitHub/issues links point to `jiozhaoyue/PureLuker` while Discord/docs/community links remain configurable.
- Switched npm publishing in `.github/workflows/publish-registries.yml` to zero-token GitHub Actions OIDC Trusted Publishing and removed legacy `NPM_TOKEN`.
- Added cross-platform deployment health monitor (`scripts/verify-deployments.mjs` + `.github/workflows/deployment-monitor.yml`) running on Linux, macOS, and Windows.

## v0.1.0-rc.2 (2026-12-25)

### Highlights

- Replaced hand-rolled PNG chunk / JSON Patch helpers with `png-chunks-extract`, `png-chunks-encode`, `png-chunk-text`, and `fast-json-patch`.
- Added OPFS recovery points & large binary media storage closure (`src/shim/opfs-storage.ts`), keeping avatars/backgrounds as raw binary when supported.
- Slimmed keep-alive audio from upstream 14.5 MB `silent-keepalive.m4a` to 2.6 KB `silence.mp3` and split default Single-File HTML into `lite` (<= 18 MB) and optional `full` (<= 65 MB).
- Added `scripts/check-glue-budget.mjs` budget & anti-wheel gate, and aligned grouped resource-read ETag / JSON Pointer contract.
- Fixed SillyTavern `/version` handshake (`agent` field) so `/st/` boots cleanly past `#preloader`.
- Fixed VS Code VSIX packaging (`repository` metadata in `apps/vscode-extension/package.json`).
- Consolidated Desktop, Android, and iOS onto a single **Tauri 2** Rust thin-shell stack (`src-tauri/src/lib.rs`) and removed the duplicate Capacitor Android/iOS shell.
- Rebuilt GitHub Actions onto a Luker-aligned single-axis 3-tier model (`dev` / `prerelease` / `stable`) with reusable `_build-web.yml`, native amd64+arm64 Docker digest merge, 6-target desktop builds, decoupled SillyTavern `/st/`, and auto-verified fast-forward upstream sync.

## v0.1.0-rc.1 (2026-12-24)

### Highlights

- Initial prerelease of PureLuker pure-frontend static Web/PWA, Docker multi-arch image, Tauri 2 desktop bundles, and Android APK thin shell.
