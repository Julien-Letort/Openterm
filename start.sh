#!/usr/bin/env bash
# macOS / Linux : lance tradingdata.fr (voir start.py).
cd "$(dirname "$0")" && exec python3 start.py "$@"
