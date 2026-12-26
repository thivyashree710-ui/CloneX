#!/usr/bin/env bash
# Builds the Windows app (CloneX-<version>-windows-x64.exe installer + .zip) on Linux. Nothing here needs Windows.
#   ./build.sh            full build
#   ./build.sh engine     only rebuild build/backend (the Python engine + web pages)
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; ROOT="$(cd "$HERE/.." && pwd)"
PYVER=3.12.8; EMBED="python-$PYVER-embed-amd64.zip"
export PATH="$HOME/.nvm/versions/node/v22.23.4/bin:$PATH"
cd "$HERE"; mkdir -p cache build
source "$HERE/tools/lowprio.sh"; check_disk

echo "== 1/4 web pages"; (cd "$ROOT/frontend" && npm run build >/dev/null)

echo "== 2/4 engine (Python $PYVER for Windows)"
[ -f "cache/$EMBED" ] || curl -fsSL -o "cache/$EMBED" "https://www.python.org/ftp/python/$PYVER/$EMBED"
B="$HERE/build/backend"; rm -rf "$B"; mkdir -p "$B/python" "$B/app_root"
unzip -q "cache/$EMBED" -d "$B/python"
python3 -m pip install --quiet --target "$B/python/Lib/site-packages" --platform win_amd64 --python-version 3.12 --implementation cp --only-binary=:all: --no-compile -r requirements-win.txt
cat > "$B/python/python312._pth" <<'PTH'
python312.zip
.
Lib\site-packages
..\app_root
import site
PTH
cp -r "$ROOT/backend/app" "$B/app_root/app"; cp "$ROOT/backend/desktop_server.py" "$B/app_root/"
mkdir -p "$B/app_root/data/models"; cp "$HERE"/models/* "$B/app_root/data/models/"   # Re-ID model + OpenVINO copies of DINOv2 (reid.py / Embedder look in <app_root>/data/models)
[ -f "$B/app_root/data/models/osnet_ain_x1_0_vehicle_reid.onnx" ] || echo "   NOTE: no Re-ID model found, so this build has no Same-vehicle matching"
[ -f "$B/app_root/data/models/dinov2_vits14_224.xml" ] || echo "   NOTE: no DINOv2 copy found, so this build has no second-model check"
if [ -f "$ROOT/data/vehicle_ref/dinov2_base_224.xml" ]; then "$ROOT/.venv/bin/python" tools/pack_ref.py "$ROOT/data" "$B/app_root/data"   # labelled reference set + your corrections: By class then works as on the website
else echo "   NOTE: no reference set found, so this build has no By class scan"; fi
node -p "require('./package.json').version" > "$B/app_root/VERSION"; cp -r "$ROOT/frontend/dist" "$B/app_root/frontend_dist"
find "$B" -name "__pycache__" -type d -prune -exec rm -rf {} +
rm -rf "$B/app_root/app/services/suggest.py.bak" 2>/dev/null || true
# NOTE: never delete "tests" folders from site-packages: numpy imports numpy/_core/tests at run time (removing it broke every scan on Windows in 0.1.2/0.1.3).
[ -d "$B/python/Lib/site-packages/numpy/_core/tests" ] || { echo "ERROR: numpy/_core/tests is missing from the engine"; exit 1; }
echo "   engine size: $(du -sh "$B" | cut -f1)"
[ "${1:-}" = "engine" ] && exit 0

echo "== 3/4 icon"; python3 - <<'PY'
from PIL import Image
im = Image.open("build/icon.png").convert("RGBA")
im.save("build/icon.ico", sizes=[(256,256),(128,128),(64,64),(48,48),(32,32),(24,24),(16,16)])
PY

echo "== 4/4 Windows app"; [ -d node_modules/electron ] || npm install --no-audit --no-fund
REPO="${CLONEX_REPO:-${GITHUB_REPOSITORY:-thivyashree710-ui/CloneX}}"; SIGNOPT=(); [ -n "${CLONEX_REPO:-${GITHUB_REPOSITORY:-thivyashree710-ui/CloneX}}" ] && SIGNOPT+=(--config.publish.provider=github --config.publish.owner="${REPO%/*}" --config.publish.repo="${REPO#*/}")  # CI only; never uploads (--publish never)
 [ "${1:-}" = sign ] && SIGNOPT+=(--config.win.signExecutable=true)   # only with CSC_LINK / CSC_KEY_PASSWORD set (a certificate you own)
npx electron-builder --win nsis --x64 --publish never "${SIGNOPT[@]}"   # one target at a time: two 7-Zip jobs at once freeze weak PCs
npx electron-builder --win zip --x64 --publish never "${SIGNOPT[@]}"
ls -la dist | grep -E "exe|zip"
