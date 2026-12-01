#!/bin/bash
# Every job of a run can replace artifacts: a job goes on only with the bytes the previous job
# measured. Arguments: pairs of SHA-256 and file; an empty or malformed sum is an error too.
set -euo pipefail
[ $# -gt 0 ] && [ $(($# % 2)) -eq 0 ] || { echo "::error::usage: sums.sh SUM FILE [SUM FILE …]"; exit 2; }
while [ $# -gt 0 ]; do
  if ! printf '%s' "$1" | grep -Eq '^[0-9a-f]{64}$'; then
    echo "::error::The previous job reported no checksum for $2. Nothing goes on."
    exit 1
  fi
  printf '%s  %s\n' "$1" "$2" | sha256sum -c -
  shift 2
done
