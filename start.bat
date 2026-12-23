@echo off
REM Windows launcher: sets up the Python venv and the UI build on first run, then starts the app and opens the browser.
setlocal
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
  echo [setup] creating virtual environment
  python -m venv .venv || (echo Python 3.10+ is required & exit /b 1)
)
".venv\Scripts\python.exe" -c "import fastapi, uvicorn, PIL" 2>nul || (
  echo [setup] installing Python dependencies
  ".venv\Scripts\pip.exe" install -q -r requirements.txt || exit /b 1
)
if not exist "frontend\dist\index.html" (
  where npm >nul 2>nul || (echo frontend\dist is missing and npm is not installed. Install Node.js 20+ once. & exit /b 1)
  echo [setup] building the web UI
  pushd frontend
  call npm install --no-audit --no-fund || exit /b 1
  call npm run build || exit /b 1
  popd
)
cd backend
"..\.venv\Scripts\python.exe" run.py %*
