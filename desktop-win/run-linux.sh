#!/usr/bin/env bash
# Starts CloneX as a desktop app on this Ubuntu PC (uses the project's Python engine).
cd "$(dirname "$0")"
export PATH="$HOME/.nvm/versions/node/v22.23.4/bin:$PATH"
exec node_modules/electron/dist/electron . --no-sandbox "$@"
