#!/bin/sh
# compat: script-old-paths — the script moved to scripts/ops/; crontabs and notes of
# existing installations still call this path, so it forwards instead of failing.
echo "[brickinventory] scripts/backup.sh moved to scripts/ops/backup.sh - please update the call." >&2
exec sh "$(dirname "$0")/ops/backup.sh" "$@"
