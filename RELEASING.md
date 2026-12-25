# PureLuker Release Guide (RELEASING)

**English** | [简体中文](./RELEASING_cn.md)

PureLuker enforces **zero `dist/` in git, zero upstream source in git, pure glue + CI releases**.

## 1. Three-Track Versioning
| Track | Trigger | Git Tag | GitHub Release | Docker Tag (`ghcr.io/jiozhaoyue/pureluker`) |
| --- | --- | --- | --- | --- |
| **Stable** | Push `vX.Y.Z` | `v0.1.0` | Stable (`latest`) | `:0.1.0`, `:latest` |
| **Prerelease** | Push `vX.Y.Z-{alpha,beta,rc}.N` | `v0.1.0-rc.1` | Prerelease | `:0.1.0-rc.1`, `:rc`/`:beta`/`:alpha` |
| **Dev** | Push `main` | None | No Release | `:dev`, `:sha-<commit>` |

## 2. Version Alignment
Before tagging, ensure `package.json`, `src-tauri/tauri.conf.json`, and `src-tauri/Cargo.toml` match the tag version (hard-checked in CI `prepare`).

## 3. Release Matrix
- **Web/PWA + Docs**: `PureLuker-<ver>-web.zip`
- **Full Dynamic Single-File HTML**: `PureLuker-<ver>-singlefile.html`
- **Multi-Arch Docker**: `ghcr.io/jiozhaoyue/pureluker:<ver>` (`linux/amd64`, `linux/arm64`)
- **Thin Shells**: Desktop Tauri (Win/Mac/Linux), VS Code `.vsix`, Android `.apk`, iOS unsigned `.ipa`, HarmonyOS NEXT unsigned `.hap`
- **Integrity & Provenance**: `SHA256SUMS.txt` + GitHub SLSA Build Provenance Attestations (`gh attestation verify <file> --repo jiozhaoyue/PureLuker`)
