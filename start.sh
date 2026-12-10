#!/usr/bin/env bash
# Lance le serveur de données (port 8000) et l'interface (port 5173).
set -e
cd "$(dirname "$0")"
[ -d .venv ] || { python3 -m venv .venv && .venv/bin/pip install -q -r backend/requirements.txt; }
[ -d frontend/node_modules ] || (cd frontend && npm install)
(cd backend && ../.venv/bin/uvicorn app:app --port 8000) &
API=$!
trap 'kill $API' EXIT
cd frontend && npx vite --port 5173 --open
