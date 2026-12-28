#!/usr/bin/env bash
# Universal Linux Installer for PureLuker & PureTavern (AGPL-3.0-only)
# Supports: Debian/Ubuntu (.deb), Fedora/RHEL/openSUSE (.rpm), Arch/CachyOS/Manjaro (.pkg.tar.zst),
#           Alpine (.apk), Flatpak (.flatpak), AppImage, and Portable (.tar.gz)
set -euo pipefail

REPO="jiozhaoyue/PureLuker"
APP="pureluker"
METHOD="auto"
VERSION=""
PREFIX="${PREFIX:-$HOME/.local}"
CURL_OPTS=(-fsSL -m 15 --speed-limit 102400 --speed-time 15)

usage() {
  cat <<EOF
Usage: install-linux.sh [options]
  --app <pureluker|puretavern>   Target application (default: pureluker)
  --method <auto|deb|rpm|pacman|apk|flatpak|appimage|tarball>
                                 Installation package format (default: auto)
  --version <tag>                Release tag (default: latest release / prerelease)
  --prefix <dir>                 Prefix for portable/AppImage install (default: ~/.local)
  -h, --help                     Show this help
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --app) APP="$2"; shift 2 ;;
    --method) METHOD="$2"; shift 2 ;;
    --version) VERSION="$2"; shift 2 ;;
    --prefix) PREFIX="$2"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown argument: $1" >&2; usage; exit 2 ;;
  esac
done

case "$APP" in
  pureluker) PRODUCT="PureLuker" ;;
  puretavern) PRODUCT="PureTavern" ;;
  *) echo "Invalid --app: $APP (expected pureluker or puretavern)" >&2; exit 2 ;;
esac

UNAME_ARCH="$(uname -m)"
case "$UNAME_ARCH" in
  x86_64|amd64) ARCH="x86_64"; DEB_ARCH="amd64" ;;
  aarch64|arm64) ARCH="aarch64"; DEB_ARCH="arm64" ;;
  *) echo "Unsupported Linux architecture: $UNAME_ARCH" >&2; exit 1 ;;
esac

if [[ -z "$VERSION" ]]; then
  VERSION="$(curl "${CURL_OPTS[@]}" "https://api.github.com/repos/${REPO}/releases" | grep -m1 '"tag_name":' | sed -E 's/.*"tag_name":[[:space:]]*"([^"]+)".*/\1/')"
fi
VER="${VERSION#v}"
BASE="https://github.com/${REPO}/releases/download/${VERSION}"

if [[ "$METHOD" == "auto" ]]; then
  if command -v apt-get >/dev/null 2>&1 || command -v dpkg >/dev/null 2>&1; then
    METHOD="deb"
  elif command -v dnf >/dev/null 2>&1 || command -v zypper >/dev/null 2>&1 || command -v rpm >/dev/null 2>&1; then
    METHOD="rpm"
  elif command -v pacman >/dev/null 2>&1; then
    METHOD="pacman"
  elif command -v apk >/dev/null 2>&1; then
    METHOD="apk"
  elif command -v flatpak >/dev/null 2>&1; then
    METHOD="flatpak"
  else
    METHOD="tarball"
  fi
fi

TMPDIR="$(mktemp -d)"
trap 'rm -rf "$TMPDIR"' EXIT

echo "Installing ${PRODUCT} ${VERSION} (${ARCH}) via ${METHOD}..."

case "$METHOD" in
  deb)
    FILE="${PRODUCT}_${VER}_${DEB_ARCH}.deb"
    curl "${CURL_OPTS[@]}" "${BASE}/${FILE}" -o "${TMPDIR}/${FILE}"
    sudo apt-get install -y "${TMPDIR}/${FILE}" || sudo dpkg -i "${TMPDIR}/${FILE}"
    ;;
  rpm)
    FILE="${PRODUCT}-${VER}-1.${ARCH}.rpm"
    curl "${CURL_OPTS[@]}" "${BASE}/${FILE}" -o "${TMPDIR}/${FILE}"
    if command -v dnf >/dev/null 2>&1; then sudo dnf install -y "${TMPDIR}/${FILE}"
    elif command -v zypper >/dev/null 2>&1; then sudo zypper --non-interactive install --allow-unsigned-rpm "${TMPDIR}/${FILE}"
    else sudo rpm -Uvh "${TMPDIR}/${FILE}"; fi
    ;;
  pacman)
    FILE="${PRODUCT}-${VER}-${ARCH}.pkg.tar.zst"
    if curl "${CURL_OPTS[@]}" "${BASE}/${FILE}" -o "${TMPDIR}/${FILE}" 2>/dev/null; then
      sudo pacman -U --noconfirm "${TMPDIR}/${FILE}"
    else
      echo "Native .pkg.tar.zst not present in ${VERSION}; falling back to AppImage..."
      METHOD="appimage"
    fi
    ;;
  apk)
    FILE="${PRODUCT}-${VER}-alpine-${ARCH}.apk"
    curl "${CURL_OPTS[@]}" "${BASE}/${FILE}" -o "${TMPDIR}/${FILE}"
    sudo apk add --allow-untrusted "${TMPDIR}/${FILE}"
    ;;
  flatpak)
    FILE="${PRODUCT}-${VER}-${ARCH}.flatpak"
    curl "${CURL_OPTS[@]}" "${BASE}/${FILE}" -o "${TMPDIR}/${FILE}"
    flatpak install --user -y "${TMPDIR}/${FILE}"
    ;;
  tarball)
    FILE="${PRODUCT}-${VER}-linux-${ARCH}.tar.gz"
    curl "${CURL_OPTS[@]}" "${BASE}/${FILE}" -o "${TMPDIR}/${FILE}"
    tar -xzf "${TMPDIR}/${FILE}" -C "${TMPDIR}"
    PREFIX="${PREFIX}" bash "${TMPDIR}/${PRODUCT}-${VER}-linux-${ARCH}/install.sh"
    ;;
  appimage)
    ;;
  *)
    echo "Unsupported --method: $METHOD" >&2; exit 2
    ;;
esac

if [[ "$METHOD" == "appimage" ]]; then
  APPIMAGE_ARCH="${DEB_ARCH}"
  [[ "$ARCH" == "aarch64" ]] && APPIMAGE_ARCH="aarch64"
  FILE="${PRODUCT}_${VER}_${APPIMAGE_ARCH}.AppImage"
  mkdir -p "${PREFIX}/bin"
  curl "${CURL_OPTS[@]}" "${BASE}/${FILE}" -o "${PREFIX}/bin/${APP}.AppImage"
  chmod +x "${PREFIX}/bin/${APP}.AppImage"
  ln -sf "${PREFIX}/bin/${APP}.AppImage" "${PREFIX}/bin/${APP}"
  echo "Installed AppImage to ${PREFIX}/bin/${APP}"
fi

echo "Done! ${PRODUCT} ${VERSION} installed."
