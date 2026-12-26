# PureLuker Release Guide (RELEASING)

**English** | [简体中文](./RELEASING_cn.md)

PureLuker enforces **zero `dist/` in git, zero upstream source in git, pure glue + CI releases**.

## 1. Single-Axis Three-Tier Model (Aligned with Luker)

PureLuker versions advance along a single SemVer axis (`package.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`) while locking the upstream commit in `upstream.lock.json` (exposed in Release titles, notes, and Docker OCI labels — never concatenated into fragile git tags):

| Tier | Trigger | Git Tag | GitHub Release | Docker Tag (`ghcr.io/jiozhaoyue/pureluker`) |
| --- | --- | --- | --- | --- |
| **Stable** | Push `vX.Y.Z` | `v0.2.0` | Stable (`latest`) | `:0.2.0`, `:latest`, `:sha-<short>` |
| **Prerelease** | Push `vX.Y.Z-{alpha,beta,rc}.N` | `v0.1.0-rc.2` | Prerelease | `:0.1.0-rc.2`, `:rc`/`:beta`/`:alpha`, `:sha-<short>` |
| **Dev** | Push `main` | None | No Release | `:dev`, `:sha-<short>` |

## 2. Version & Changelog Checks

Before tagging, CI `prepare` hard-checks:
1. Tag version (without `v`), `package.json`, `src-tauri/tauri.conf.json`, and `src-tauri/Cargo.toml` are **identical**.
2. `CHANGELOG.md` contains a non-empty `## v<version> (YYYY-MM-DD)` section (extracted by `.github/scripts/release-notes.sh`).

Verify locally before pushing a tag:

```bash
node .github/scripts/release-meta.mjs --check-versions
bash .github/scripts/release-notes.sh v0.1.0-rc.2
npm run verify
```

## 3. Release Matrix (Single `release.yml` Entry)

- **Web/PWA + Docs**: `PureLuker-<ver>-web.zip`
- **Single-File HTML**:
  - Lite (default, `<= 18 MB`): `PureLuker-<ver>-singlefile-lite.html`
  - Full (offline archive, `<= 65 MB`): `PureLuker-<ver>-singlefile-full.html`
- **Docker (native `linux/amd64` + `linux/arm64` digest merge)**: `ghcr.io/jiozhaoyue/pureluker:<ver>`
- **Thin Shells (Unified Tauri 2 Rust Core, zero bundled Node)**:
  - Desktop (6 targets): Windows (`x64`, `arm64`), macOS (`arm64`, `x64`), Linux (`x64`, `arm64`)
  - Android: `PureLuker-<ver>-android-arm64.apk`
  - iOS (unsigned sideload IPA): `PureLuker-<ver>-ios-unsigned.ipa`
- **Additional Shells**: VS Code `PureLuker-<ver>.vsix`, Browser Extras (`PureLuker-<ver>-userscript.user.js`, `PureLuker-<ver>-browser-ext-chromium.zip`, `PureLuker-<ver>-browser-ext-firefox.zip`), HarmonyOS NEXT `PureLuker-<ver>-harmony-staged-src.tar.gz` (or unsigned `.hap` with DevEco CLI)
- **Integrity & Provenance**: `SHA256SUMS.txt` + GitHub SLSA Build Provenance Attestations (`gh attestation verify <file> --repo jiozhaoyue/PureLuker`)
- **Community & Developer Registries**: see [packaging/README.md](./packaging/README.md) and `.github/workflows/publish-registries.yml` (`npm`, `Open VSX`, and `VS Code Marketplace`; app stores like Microsoft Store / Apple App Store / Google Play excluded).

## 4. Upstream Sync & Decoupled Targets

- **Luker primary** gates `ci.yml` and `dev-preview.yml` (Pages + Docker `:dev`).
- **SillyTavern (`/st/`)** runs independently in `sillytavern.yml` and never blocks Luker releases.
- **`sync-upstream.yml`** verifies upstream updates before touching `main`: passing updates auto-commit directly to `main` (no manual PR review required); failing updates leave `main` untouched and open/comment an alert issue.
