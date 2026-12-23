#!/usr/bin/env bash
# Builds the Linux engine (portable Python 3.12 + packages) into build/linux-backend, then AppImage + .deb.
#   ./build-linux.sh engine   only the engine      ./build-linux.sh   engine + packages
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; cd "$HERE"; mkdir -p cache build
export PATH="$HOME/.nvm/versions/node/v22.23.4/bin:$PATH"
PYTAR="cpython-3.12.16+20261215-x86_64-unknown-linux-gnu-install_only.tar.gz"
URL="https://github.com/astral-sh/python-build-standalone/releases/download/20261215/${PYTAR//+/%2B}"
source "$HERE/tools/lowprio.sh"; check_disk
[ -d build/backend/app_root ] || { echo "Run ./build.sh engine first (it makes the shared app_root)."; exit 1; }
if [ ! -x build/linux-backend/python/bin/python3 ]; then
  rm -rf build/linux-backend; mkdir -p build/linux-backend
  [ -f "cache/$PYTAR" ] || curl -fL --retry 3 -o "cache/$PYTAR" "$URL"
  tar -xzf "cache/$PYTAR" -C build/linux-backend          # creates build/linux-backend/python
  build/linux-backend/python/bin/python3 -m pip install --no-cache-dir --only-binary=:all: -r requirements-win.txt
  prune_python_tree build/linux-backend/python
fi
rm -rf build/linux-backend/app_root; cp -a build/backend/app_root build/linux-backend/app_root
echo "engine ready: $(du -sh build/linux-backend | cut -f1)"
[ "${1:-}" = engine ] && exit 0
REPO="${CLONEX_REPO:-${GITHUB_REPOSITORY:-thivyashree710-ui/CloneX}}"; PUB=(); [ -n "${CLONEX_REPO:-${GITHUB_REPOSITORY:-thivyashree710-ui/CloneX}}" ] && PUB=(--config.publish.provider=github --config.publish.owner="${REPO%/*}" --config.publish.repo="${REPO#*/}")
npx electron-builder --linux AppImage "${PUB[@]}" --x64 --publish never; tools/make-deb.sh
