#!/bin/bash
# A tag vX.Y.Z releases the image main already built, checked and signed, instead of building again:
# the same digest keeps its signature (identity …@refs/heads/main, so check-image.sh needs no change)
# and its attestations. The tagged commit must lie on main with green CI, package.json and the
# CHANGELOG must name the version, and the image comes from the last commit that changed Web-App/.
# Run in the full checkout of the tagged commit; REF, REPO and GH_TOKEN via env. Writes release,
# source (short commit of the image), latest and minor (whether the version is the newest overall
# and within X.Y, so an older patch release never moves `latest` or `X.Y` back).
set -euo pipefail
if ! [[ "$REF" =~ ^refs/tags/v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]]; then
  echo "::error::$REF is not a release tag vX.Y.Z — no release."
  exit 1
fi
VERSION="${REF#refs/tags/v}"
SHA=$(git rev-parse HEAD)
PACKAGE=$(jq -r .version Web-App/package.json)
if [ "$PACKAGE" != "$VERSION" ]; then
  echo "::error::Web-App/package.json says $PACKAGE, the tag says $VERSION — bump the version on main first (docs/RELEASING.md)."
  exit 1
fi
if ! grep -Eq "^## \[$(printf '%s' "$VERSION" | sed 's/\./\\./g')\]" Web-App/CHANGELOG.md; then
  echo "::error::Web-App/CHANGELOG.md has no section “## [$VERSION]” — move “Unreleased” there first (docs/RELEASING.md)."
  exit 1
fi
# Anyone with write access can tag any commit; only what lies on main went through review and CI.
STATE=$(gh api "repos/$REPO/compare/main...$SHA" --jq .status) || STATE=unknown
case "$STATE" in
  identical|behind) ;;
  *) echo "::error::v$VERSION points to $SHA, which does not lie on main ($STATE) — no release."; exit 1 ;;
esac
green=$(gh api "repos/$REPO/actions/workflows/web-ci.yml/runs?head_sha=$SHA&status=success&per_page=1" --jq '.total_count') || green=0
if ! [ "${green:-0}" -ge 1 ] 2>/dev/null; then
  echo "::error::No green CI run on $SHA — no release."
  exit 1
fi
# main builds an image only for a commit that changed these paths (gate.sh); that one is released.
SOURCE=$(git log -1 --format=%h --abbrev=7 HEAD -- Web-App .github/workflows/docker-publish.yml .github/scripts/docker)
if ! [[ "$SOURCE" =~ ^[0-9a-f]{7}$ ]]; then
  echo "::error::No commit with an image below $SHA — no release."
  exit 1
fi
newest() { sort -V | tail -1; }
TAGS=$(git tag -l 'v[0-9]*.[0-9]*.[0-9]*' | grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' || true)
ALL=$(printf '%s\nv%s\n' "$TAGS" "$VERSION" | grep . | newest)
MINOR=$(printf '%s\nv%s\n' "$TAGS" "$VERSION" | grep -F "v${VERSION%.*}." | newest)
{
  echo "release=$VERSION"
  echo "source=$SOURCE"
  echo "latest=$([ "$ALL" = "v$VERSION" ] && echo true || echo false)"
  echo "minor=$([ "$MINOR" = "v$VERSION" ] && echo true || echo false)"
} >> "$GITHUB_OUTPUT"
echo "v$VERSION ($SHA) releases the image sha-$SOURCE."
