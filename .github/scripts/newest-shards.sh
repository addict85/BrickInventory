#!/usr/bin/env bash
# Keeps the newest result of every shard: a re-run uploads web-shard-<shard>-<attempt> beside the result of
# the attempt before, and the red one left in place kept the job `test` red although every shard was green.
set -euo pipefail
dir="${1:?folder with web-shard-<shard>-<attempt>}"
for d in "$dir"/web-shard-*-*; do
  [ -d "$d" ] || continue
  shard=${d%-*}
  newest=$(printf '%s\n' "$shard"-* | sed 's/.*-//' | sort -n | tail -n 1)
  [ "${d##*-}" = "$newest" ] || { echo "$(basename "$d"): replaced by attempt $newest"; rm -r "$d"; }
done
