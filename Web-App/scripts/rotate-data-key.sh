#!/bin/sh
# compat: script-old-paths — the script moved to scripts/ops/; crontabs and notes of
# existing installations still call this path, so it forwards instead of failing.
echo "[brickinventory] scripts/rotate-data-key.sh moved to scripts/ops/rotate-data-key.sh - please update the call." >&2
exec sh "$(dirname "$0")/ops/rotate-data-key.sh" "$@"
