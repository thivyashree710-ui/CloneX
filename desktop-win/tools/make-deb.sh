#!/usr/bin/env bash
# Makes dist/CloneX-<version>-linux-x64.deb from dist/linux-unpacked with Ubuntu's own dpkg-deb (no downloads, low CPU).
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"; cd "$HERE"
source "$HERE/tools/lowprio.sh"; check_disk
VER=$(node -p "require('./package.json').version"); SRC=dist/linux-unpacked; ROOT=cache/debroot
[ -x "$SRC/clonex" ] || { echo "Run electron-builder --linux dir first ($SRC missing)"; exit 1; }
rm -rf "$ROOT"; mkdir -p "$ROOT/DEBIAN" "$ROOT/opt" "$ROOT/usr/bin" "$ROOT/usr/share/applications" "$ROOT/usr/share/icons/hicolor/512x512/apps"
cp -a "$SRC" "$ROOT/opt/CloneX"; ln -s /opt/CloneX/clonex "$ROOT/usr/bin/clonex"
cp build/icon.png "$ROOT/usr/share/icons/hicolor/512x512/apps/clonex.png"
cat > "$ROOT/usr/share/applications/clonex.desktop" <<D
[Desktop Entry]
Name=CloneX
Comment=Find duplicate pictures and sort them into classes
Exec=/opt/CloneX/clonex %U
Icon=clonex
Terminal=false
Type=Application
Categories=Graphics;Utility;
Keywords=duplicates;pictures;photos;
StartupWMClass=CloneX
D
SIZE=$(du -sk "$ROOT/opt" | cut -f1)
cat > "$ROOT/DEBIAN/control" <<C
Package: clonex
Version: $VER
Section: graphics
Priority: optional
Architecture: amd64
Installed-Size: $SIZE
Maintainer: CloneX <noreply@clonex.invalid>
Depends: libgtk-3-0, libnotify4, libnss3, libxss1, libxtst6, xdg-utils, libatspi2.0-0, libuuid1, libsecret-1-0
Description: Find duplicate pictures and sort them into classes
 CloneX runs on your own computer. Nothing is uploaded.
C
printf '#!/bin/sh\nchmod 4755 /opt/CloneX/chrome-sandbox 2>/dev/null || true\nupdate-desktop-database -q 2>/dev/null || true\nexit 0\n' > "$ROOT/DEBIAN/postinst"; chmod 755 "$ROOT/DEBIAN/postinst"
chmod 755 "$ROOT/opt/CloneX/clonex"
OUT="dist/CloneX-$VER-linux-x64.deb"
dpkg-deb --root-owner-group -Zgzip -z6 --build "$ROOT" "$OUT"
rm -rf "$ROOT"
ls -la "$OUT"; dpkg-deb --info "$OUT" | sed -n 1,12p
