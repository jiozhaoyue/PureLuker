#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Mirrors funnycups/Luker's .github/scripts/release-notes.sh:
# Extract the release section for <tag> from CHANGELOG.md and append the Download Guide & upstream lock metadata.

set -euo pipefail

if [[ $# -lt 1 ]]; then
  echo "usage: $0 <tag> [changelog-path]" >&2
  exit 2
fi

tag="$1"
changelog="${2:-CHANGELOG.md}"
version="${tag#v}"
target="## v${version} ("

if [[ ! -f "$changelog" ]]; then
  echo "Changelog not found: ${changelog}" >&2
  exit 1
fi

body="$(awk -v target="$target" '
  index($0, target) == 1 { found = 1; next }
  found && /^## / { exit }
  found { lines[++count] = $0 }
  END {
    if (!found) exit 1
    while (count > 0 && lines[count] ~ /^[[:space:]]*$/) count--
    start = 1
    while (start <= count && lines[start] ~ /^[[:space:]]*$/) start++
    for (i = start; i <= count; i++) {
      print lines[i]
    }
  }
' "$changelog")" || {
  echo "No '## v${version} (' section in ${changelog}. Add the release section before tagging." >&2
  exit 1
}

if [[ -z "$body" ]]; then
  echo "Section '## v${version}' in ${changelog} is empty." >&2
  exit 1
fi

upstream_repo="$(node -p "try{require('./upstream.lock.json').repository||'funnycups/Luker'}catch{'funnycups/Luker'}")"
upstream_tag="$(node -p "try{const l=require('./upstream.lock.json');l.tag||l.branch||'release'}catch{'release'}")"
upstream_short="$(node -p "try{(require('./upstream.lock.json').commit||'').slice(0,8)}catch{''}")"
gh_repo="${GITHUB_REPOSITORY:-jiozhaoyue/PureLuker}"
image="${IMAGE_NAME:-ghcr.io/$(echo "$gh_repo" | tr '[:upper:]' '[:lower:]')}"
channel="${RELEASE_CHANNEL:-latest}"

printf '%s\n' "$body"

cat <<EOF

## Upstream Baseline

- **Repository**: \`${upstream_repo}\`
- **Locked Ref**: \`${upstream_tag}\` (\`${upstream_short}\`)

## Download Guide

> **Browser Extension Notice**
> To use **third-party browser extensions** (Chrome/Edge), run the pure-frontend edition in a real browser (static host / Docker / GitHub Pages / Cloudflare Pages). Desktop and mobile WebViews cannot load browser extensions.

### Web / PWA & Single-File HTML

- **Web/PWA + Docs**: \`PureLuker-${version}-web.zip\`
- **Single-File Lite (default, <= 18 MB)**: \`PureLuker-${version}-singlefile-lite.html\` (lazy-loads optional heavy chunks)
- **Single-File Full (offline archive)**: \`PureLuker-${version}-singlefile-full.html\` (embeds all optional chunks)

### Docker (Multi-Arch \`linux/amd64\` + \`linux/arm64\`)

- \`${image}:${version}\` (channel tag: \`${image}:${channel}\`)

### Thin Shells (Unified Tauri 2 Rust Core, Zero Bundled Node)

- **Desktop**: Windows (\`x64\`, \`arm64\`), macOS (\`arm64\`, \`x64\`), Linux (\`x64\`, \`arm64\`)
- **Android**: \`PureLuker-${version}-android-arm64.apk\`
- **iOS (unsigned sideload IPA)**: \`PureLuker-${version}-ios-unsigned.ipa\`
- **VS Code**: \`PureLuker-${version}.vsix\`
- **HarmonyOS NEXT**: \`PureLuker-${version}-harmony-staged-src.tar.gz\` (or unsigned \`.hap\` when DevEco CLI is present)

### Integrity & Build Provenance

- Verify checksums: \`sha256sum -c SHA256SUMS.txt\`
- Verify SLSA provenance: \`gh attestation verify <file> --repo ${gh_repo}\`
EOF
