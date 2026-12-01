#!/bin/bash
# Joins the per-platform digests (file names in the current folder) of IMAGE into one index and
# pushes it only by digest: a tag like latest would otherwise pull an image Trivy has not checked
# and cosign has not signed. The dry run yields the digest; the push's output must confirm it.
# Then every platform of EXPECTED_PLATFORMS must be in it (“unknown” entries are attestations).
set -euo pipefail
SOURCES=$(for d in *; do printf '%s@sha256:%s ' "$IMAGE" "$d"; done)
# shellcheck disable=SC2086
INDEX="$(docker buildx imagetools create --dry-run $SOURCES)"
EXPECTED="sha256:$(printf '%s' "$INDEX" | sha256sum | cut -d' ' -f1)"
# shellcheck disable=SC2086
docker buildx imagetools create --metadata-file "$RUNNER_TEMP/manifest-meta.json" -t "$IMAGE@$EXPECTED" $SOURCES
DIGEST="$(jq -r '.["containerimage.descriptor"].digest // .["containerimage.digest"] // empty' "$RUNNER_TEMP/manifest-meta.json")"
case "$DIGEST" in (sha256:*) ;; (*) echo "::error::No digest in the output of the push"; cat "$RUNNER_TEMP/manifest-meta.json"; exit 1 ;; esac
[ "$DIGEST" = "$EXPECTED" ] || { echo "::error::Pushed $DIGEST, expected $EXPECTED"; exit 1; }

FOUND="$(docker buildx imagetools inspect "$IMAGE@$DIGEST" --raw | jq -r '
  [ .manifests[]? | select(.platform.os == "linux" and .platform.architecture != "unknown")
    | "linux/" + .platform.architecture ] | unique | join(" ")')"
for p in $EXPECTED_PLATFORMS; do
  case " $FOUND " in (*" $p "*) ;; (*) echo "::error::Missing in the published manifest: $p (contained: $FOUND)"; exit 1 ;; esac
done
echo "digest=$DIGEST" >> "$GITHUB_OUTPUT"
