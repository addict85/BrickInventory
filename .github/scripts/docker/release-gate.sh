#!/bin/bash
# A tag vX.Y.Z releases the image main already built, checked and signed, instead of building again:
# the same digest keeps its signature (identity …@refs/heads/main, so check-image.sh needs no change)
# and its attestations. The run must be docker-publish.yml on main, RELEASE a tag (not a branch) on a
# commit of main with green CI, package.json and the CHANGELOG must name the version, and the image
# comes from the last commit that changed Web-App/. Run in the full checkout of the tag; RELEASE,
# WORKFLOW_REF, REPO and GH_TOKEN via env. Writes release, tag_name, source (short commit of the image),
# latest and minor (whether the version is the newest overall and within X.Y, so an older patch
# release never moves `latest` or `X.Y` back).
set -euo pipefail
if [ "$WORKFLOW_REF" != refs/heads/main ]; then
  echo "::error::A release runs only from main ($WORKFLOW_REF) — only there the environment docker-hub opens."
  exit 1
fi
if ! [[ "$RELEASE" =~ ^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]]; then
  echo "::error::$RELEASE is not a release tag vX.Y.Z — no release."
  exit 1
fi
VERSION="${RELEASE#v}"
SHA=$(git rev-parse HEAD)
# A branch of the same name would check out as well; only the tag counts.
if [ "$(git rev-parse -q --verify "refs/tags/$RELEASE^{commit}" || true)" != "$SHA" ]; then
  echo "::error::$RELEASE is no tag on the checked-out commit $SHA — no release."
  exit 1
fi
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
# main builds an image only for a push that changed these paths (gate.sh); that one is released. Along the
# first parent, as there: a merged pull request has its image under the merge commit, not under its own last one.
SOURCE=$(git log -1 --first-parent --format=%h --abbrev=7 HEAD -- Web-App .github/workflows/docker-publish.yml .github/scripts/docker)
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
  echo "tag_name=$RELEASE"
  echo "source=$SOURCE"
  echo "latest=$([ "$ALL" = "v$VERSION" ] && echo true || echo false)"
  echo "minor=$([ "$MINOR" = "v$VERSION" ] && echo true || echo false)"
} >> "$GITHUB_OUTPUT"
echo "v$VERSION ($SHA) releases the image sha-$SOURCE."
