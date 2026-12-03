#!/bin/bash
# Last: only a checked, signed and attested IMAGE@DIGEST gets the tags from META
# (docker/metadata-action JSON). One source yields a copy with the same digest; the re-check
# catches a tag that points elsewhere.
set -euo pipefail
TARGET="$IMAGE@$DIGEST"
case "$TARGET" in (*@sha256:*) ;; (*) echo "::error::No signed digest ($TARGET)"; exit 1 ;; esac
# shellcheck disable=SC2046 # one -t per tag
docker buildx imagetools create $(jq -cr '.tags | map("-t " + .) | join(" ")' <<< "$META") "$TARGET"
for t in $(jq -r '.tags[]' <<< "$META"); do
  ACTUAL="$(docker buildx imagetools inspect "$t" --format '{{json .Manifest}}' | jq -r .digest)"
  [ "$ACTUAL" = "$DIGEST" ] || { echo "::error::$t points to $ACTUAL instead of $DIGEST"; exit 1; }
  echo "Getaggt: $t → $ACTUAL" >> "$GITHUB_STEP_SUMMARY"
done
