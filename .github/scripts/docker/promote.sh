#!/bin/bash
# Resolves IMAGE:sha-SOURCE to the digest its signature names: only an image docker-publish.yml signed on
# main is released, and exactly that digest gets the release tags (set-tags.sh), no second resolution.
set -euo pipefail
[[ "$SOURCE" =~ ^[0-9a-f]{7}$ ]] || { echo "::error::No source commit ($SOURCE)"; exit 1; }
IDENTITY="https://github.com/$REPO/.github/workflows/docker-publish.yml@refs/heads/main"
if ! OUTPUT=$(cosign verify "$IMAGE:sha-$SOURCE" --certificate-identity "$IDENTITY" \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com); then
  echo "::error::$IMAGE:sha-$SOURCE has no signature from main — was the image of that commit published?"
  exit 1
fi
DIGEST=$(printf '%s\n' "$OUTPUT" | jq -r '.[].critical.image."docker-manifest-digest"' | sort -u)
if ! [[ "$DIGEST" =~ ^sha256:[0-9a-f]{64}$ ]]; then
  echo "::error::$IMAGE:sha-$SOURCE: expected exactly one signed digest, found: ${DIGEST:-none}"
  exit 1
fi
echo "digest=$DIGEST" >> "$GITHUB_OUTPUT"
echo "Freigegeben: $IMAGE@$DIGEST (sha-$SOURCE)" >> "$GITHUB_STEP_SUMMARY"
