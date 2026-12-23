#!/usr/bin/env bash
# Linux/macOS launcher: sets up the Python venv and the UI build on first run, then starts the app and opens the browser.
set -euo pipefail
cd "$(dirname "$0")"
PY="${PYTHON:-python3}"
if [ ! -x .venv/bin/python ]; then
  echo "[setup] creating virtual environment (.venv)"; "$PY" -m venv --system-site-packages .venv
fi
if ! .venv/bin/python -c "import fastapi, uvicorn, PIL" 2>/dev/null; then
  echo "[setup] installing Python dependencies"; .venv/bin/pip install -q -r requirements.txt
fi
if [ ! -f frontend/dist/index.html ]; then
  if command -v npm >/dev/null 2>&1; then
    echo "[setup] building the web UI (needs internet once, for npm packages)"; (cd frontend && npm install --no-audit --no-fund && npm run build)
  else
    echo "frontend/dist is missing and npm is not installed. Install Node.js 20+ once, or copy a prebuilt frontend/dist." >&2; exit 1
  fi
fi
cd backend
exec ../.venv/bin/python run.py "$@"
