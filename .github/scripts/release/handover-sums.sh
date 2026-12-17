#!/bin/bash
# The job “Übergabe an das Signieren” (without project code) attests, as an annotation, the
# checksums the build job measured right after the build; only that annotation of build run RUN
# counts. Writes sha256_apk (the checked, never published APK) and sha256_aab.
set -euo pipefail
JOBS=$(gh api "repos/$GITHUB_REPOSITORY/actions/runs/$RUN/jobs?per_page=100" \
  --jq '[.jobs[] | select(.name == "Übergabe an das Signieren" and .conclusion == "success") | .id] | join(" ")')
# shellcheck disable=SC2086 # split into the job ids
set -- $JOBS
if [ "$#" -ne 1 ]; then
  echo "::error::The build run $RUN does not have exactly one green handover ($#). Nothing is signed."
  exit 1
fi
NOTE=$(gh api "repos/$GITHUB_REPOSITORY/check-runs/$1/annotations" \
  --jq '[.[] | select(.title == "Prüfsummen zum Signieren") | .message] | if length == 1 then .[0] else "" end')
APK=$(printf '%s' "$NOTE" | sed -nE 's/^apk=([0-9a-f]{64}) aab=([0-9a-f]{64})$/\1/p')
AAB=$(printf '%s' "$NOTE" | sed -nE 's/^apk=([0-9a-f]{64}) aab=([0-9a-f]{64})$/\2/p')
if [ -z "$APK" ] || [ -z "$AAB" ]; then
  echo "::error::The handover in build run $RUN names no unique checksums. Nothing is signed."
  exit 1
fi
{ echo "sha256_apk=$APK"; echo "sha256_aab=$AAB"; } >> "$GITHUB_OUTPUT"

