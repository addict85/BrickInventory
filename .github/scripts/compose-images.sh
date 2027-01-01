#!/bin/bash
# The foreign images pinned by digest in Web-App/compose.yaml and the base of Dockerfile.postgres (the same one as a rule),
# as a JSON list (output images) for the Trivy matrix, so Dependabot maintains the only place.
# Reports a tag that moved on without a Dependabot PR arriving. Run from the repository root.
set -euo pipefail
{ sed -n 's/^[[:space:]]*image:[[:space:]]*\([^[:space:]#]*@sha256:[0-9a-f]\{64\}\).*/\1/p' Web-App/compose.yaml
  sed -n 's/^FROM[[:space:]]\{1,\}\([^[:space:]]*@sha256:[0-9a-f]\{64\}\).*/\1/p' Web-App/Dockerfile.postgres
} | sort -u > images.txt
[ -s images.txt ] || { echo "::error title=compose.yaml::No image found by digest."; exit 1; }
echo "images=$(jq -R . images.txt | jq -sc .)" >> "$GITHUB_OUTPUT"
[ "${CHECK_TAGS:-}" = 1 ] || exit 0
while read -r ref; do
  tag=${ref%@*}; pinned=${ref#*@}
  current=$(docker buildx imagetools inspect "$tag" --format '{{json .Manifest}}' | jq -r .digest) || {
    echo "::warning title=Digest unknown::$tag could not be queried."; continue; }
  if [ "$current" = "$pinned" ]; then echo "$tag: current"
  else echo "::warning title=Digest outdated::$tag is pinned at $pinned, the tag points to $current."; fi
done < images.txt
