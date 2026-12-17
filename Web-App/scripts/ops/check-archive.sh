#!/bin/sh
# Checks a data archive of backup.sh before restore.sh unpacks it: only files and folders
# under data/, no absolute path, no "..", no link. A planted archive would otherwise write
# beyond data/, for example through a link data/x -> /etc followed by data/x/… .
set -eu

ARCHIVE="${1:-}"
fail() { echo "[restore] ERROR: $ARCHIVE $1; aborted, nothing changed." >&2; exit 1; }

[ -f "$ARCHIVE" ] || fail "does not exist"
tar tzf "$ARCHIVE" >/dev/null 2>&1 || fail "is not a readable tar.gz"

names=$(tar tzf "$ARCHIVE")
[ -n "$names" ] || fail "is empty"
if printf '%s\n' "$names" | grep -Ev '^data(/|$)' >/dev/null; then
  fail "contains entries outside data/"
fi
if printf '%s\n' "$names" | grep -E '(^|/)\.\.(/|$)' >/dev/null; then
  fail "contains paths with .."
fi
# First character of the long listing: - file, d folder; anything else (l link, h hard
# link, devices, FIFOs) has no business in data/.
if tar tzvf "$ARCHIVE" | cut -c1 | grep -Ev '^[-d]$' >/dev/null; then
  fail "contains links or special files"
fi
