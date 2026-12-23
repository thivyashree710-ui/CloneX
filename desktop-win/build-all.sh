#!/usr/bin/env bash
# One-at-a-time, low-priority build of every CloneX package. Safe to run on a busy PC.
#   ./build-all.sh            Windows installer, Windows zip, Linux AppImage, Linux .deb, checksums
#   ./build-all.sh win|linux  only that platform
# Output: dist/    Log: dist/build-report.txt
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; cd "$HERE"
source "$HERE/tools/lowprio.sh"
export PATH="$HOME/.nvm/versions/node/v22.23.4/bin:$PATH"
WHAT="${1:-all}"
check_disk
pgrep -f suggest_worker.py >/dev/null && echo "note: an AI suggestion worker is running (not started by this build); it is left alone."
mkdir -p dist; : > dist/build-report.txt
stage() { local t0=$SECONDS; report "start $1" | tee -a dist/build-report.txt; shift; local n=0; until "$@" >> dist/build-report.txt 2>&1; do n=$((n+1)); [ $n -ge 4 ] && { echo "step failed after 4 tries (see dist/build-report.txt)"; return 1; }; echo "network hiccup, retrying ($n)" | tee -a dist/build-report.txt; sleep 8; done
          report "done  (${SECONDS}s total, $((SECONDS-t0))s this step)" | tee -a dist/build-report.txt; check_disk; }
REPO="${CLONEX_REPO:-${GITHUB_REPOSITORY:-thivyashree710-ui/CloneX}}"
EB="npx electron-builder --publish never --x64"
[ -n "$REPO" ] && EB="$EB --config.publish.provider=github --config.publish.owner=${REPO%/*} --config.publish.repo=${REPO#*/}"
# Windows needs Electron's Windows files. Use the copy already on this PC (no network); download only if there is none.
ELV=$(node -p "require('./node_modules/electron/package.json').version")
WINZIP=$(ls ~/.cache/electron/*/electron-v${ELV}-win32-x64.zip 2>/dev/null | head -1 || true)
WINOPT=""
if [ -n "$WINZIP" ]; then
  [ -d cache/electron-win ] || { mkdir -p cache/electron-win; unzip -q "$WINZIP" -d cache/electron-win; }
  WINOPT="--config.electronDist=cache/electron-win --config.electronVersion=$ELV"
fi
[ "$WHAT" = linux ] || { [ -d build/backend/app_root ] || stage "windows engine" ./build.sh engine
  stage "windows installer" $EB --win nsis $WINOPT
  stage "windows zip" $EB --win zip $WINOPT; }
[ "$WHAT" = win ] || { [ -x build/linux-backend/python/bin/python3 ] || stage "linux engine" ./build-linux.sh engine
  stage "linux AppImage" $EB --linux AppImage --config.electronDist=node_modules/electron/dist --config.electronVersion=$(node -p "require('./node_modules/electron/package.json').version")
  stage "linux deb" tools/make-deb.sh; }
stage "checksums" node tools/checksums.mjs
echo; echo "== files"; ls -la dist | grep -E "CloneX-|SHA256"; echo "== report: dist/build-report.txt"
