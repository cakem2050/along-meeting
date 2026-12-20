#!/usr/bin/env bash
set -euo pipefail

# Along Meeting — 1-Line Standalone macOS Menu Bar App Installer
# Downloads the latest Universal .dmg from GitHub Releases, copies Along Meeting.app
# to /Applications, clears Gatekeeper quarantine, and launches the app.

REPO="${ALONG_MEETING_REPO:-cakem2050/along-meeting}"
INSTALL_DIR="${ALONG_MEETING_INSTALL_DIR:-/Applications}"
APP_NAME="Along Meeting.app"

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "Error: Along Meeting Standalone App is for macOS only." >&2
  exit 1
fi

TMP_DIR="$(mktemp -d /tmp/along-meeting-install.XXXXXX)"
MOUNT_POINT="${TMP_DIR}/mnt"
DMG_PATH="${TMP_DIR}/Along-Meeting.dmg"

cleanup() {
  if [[ -d "${MOUNT_POINT}" ]]; then
    hdiutil detach "${MOUNT_POINT}" -quiet >/dev/null 2>&1 || true
  fi
  rm -rf "${TMP_DIR}"
}
trap cleanup EXIT

echo "-> Finding latest Along Meeting macOS release from github.com/${REPO}..."
RELEASE_JSON="$(curl -fsSL "https://api.github.com/repos/${REPO}/releases/latest")"

DMG_URL="$(printf '%s' "${RELEASE_JSON}" | python3 -c '
import json, sys
data = json.load(sys.stdin)
assets = data.get("assets") or []
preferred = [a for a in assets if a.get("name", "").endswith("-universal.dmg")]
if not preferred:
    preferred = [a for a in assets if a.get("name", "").endswith(".dmg")]
if not preferred:
    sys.exit(1)
print(preferred[0]["browser_download_url"])
' 2>/dev/null || true)"

if [[ -z "${DMG_URL}" ]]; then
  echo "Error: No macOS .dmg asset found in the latest GitHub Release of ${REPO}." >&2
  echo "You can build locally with: npm run build:macos:universal" >&2
  exit 1
fi

echo "-> Downloading ${DMG_URL}..."
curl -fL --progress-bar "${DMG_URL}" -o "${DMG_PATH}"

echo "-> Mounting disk image..."
mkdir -p "${MOUNT_POINT}"
hdiutil attach "${DMG_PATH}" -nobrowse -readonly -mountpoint "${MOUNT_POINT}" -quiet

if [[ ! -d "${MOUNT_POINT}/${APP_NAME}" ]]; then
  echo "Error: ${APP_NAME} not found inside downloaded DMG." >&2
  exit 1
fi

echo "-> Stopping any running Along Meeting instance..."
pkill -x "AlongMeeting" >/dev/null 2>&1 || true
sleep 0.5

TARGET_APP="${INSTALL_DIR}/${APP_NAME}"
echo "-> Installing to ${TARGET_APP}..."
rm -rf "${TARGET_APP}"
cp -R "${MOUNT_POINT}/${APP_NAME}" "${TARGET_APP}"

echo "-> Clearing macOS Gatekeeper quarantine attribute..."
xattr -cr "${TARGET_APP}"

echo "-> Launching Along Meeting..."
open "${TARGET_APP}"

echo ""
echo "Installed ${APP_NAME} successfully!"
echo "Look for the waveform icon in your macOS Menu Bar at the top of the screen."
