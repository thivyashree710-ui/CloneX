# Sourced by the build scripts. Makes packaging gentle on the computer and refuses to start when disk space is low.
#   - lowest CPU and disk priority for this script and everything it starts
#   - medium (not maximum) compression: much less CPU, files only a little bigger
#   - stops early if the disk is nearly full
#   - the Python suggestion worker is never started by builds (DIF_SUGGEST=0)
MIN_FREE_GB="${MIN_FREE_GB:-12}"
renice -n 19 -p $$ >/dev/null 2>&1 || true
ionice -c3 -p $$ >/dev/null 2>&1 || true
export ELECTRON_BUILDER_COMPRESSION_LEVEL="${ELECTRON_BUILDER_COMPRESSION_LEVEL:-5}"
export NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=1536}"
export DIF_SUGGEST=0 DIF_DEEP=0
check_disk() {
  local free_gb; free_gb=$(df -BG --output=avail "$HERE" | tail -1 | tr -dc 0-9)
  echo "disk free: ${free_gb} GB (need ${MIN_FREE_GB} GB)"
  [ "$free_gb" -ge "$MIN_FREE_GB" ] || { echo "Not enough free disk space. Free some space or run MIN_FREE_GB=<smaller> ./$(basename "$0")."; exit 3; }
}
report() { # report <label>
  printf '[%s] %s | load %s | disk free %s | swap used %s\n' "$(date +%H:%M:%S)" "$1" "$(cut -d' ' -f1-3 /proc/loadavg)" \
    "$(df -h --output=avail "$HERE" | tail -1 | tr -d ' ')" "$(free -h | awk '/Swap/{print $3}')"
}
prune_python_tree() { # prune_python_tree <dir>  (only our own build folders, never user data)
  find "$1" -type d \( -name __pycache__ -o -name tests -o -name test -o -name idlelib -o -name tkinter -o -name turtledemo -o -name ensurepip \) -prune -exec rm -rf {} + 2>/dev/null || true
  find "$1" -type f \( -name '*.pyi' -o -name '*.pyc' \) -delete 2>/dev/null || true
}
