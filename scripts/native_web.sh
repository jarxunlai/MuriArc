#!/bin/sh
set -eu
cd "$(dirname "$0")" || exit 1
action=${1:-open}
if [ "$#" -gt 0 ]; then shift; fi
exec python3 -B native_web.py "$action" --home "${MURIARC_NATIVE_HOME:-$HOME/.local/share/muriarc-web-preview}" "$@"
