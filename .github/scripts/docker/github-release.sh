#!/bin/bash
# The GitHub release of vVERSION: the CHANGELOG section as notes, then the released digests and how to
# check them. No attachment: the images are the release. LATEST decides the badge also for a release the
# maintainer already created by hand: GitHub gives it to the newest entry, even to an older patch. Runs with contents: write and no secret.
set -euo pipefail
NOTES="$RUNNER_TEMP/notes.md"
node .github/scripts/docker/changelog-section.js "$VERSION" Web-App/CHANGELOG.md > "$NOTES"
{
  echo ""
  echo "## Images"
  echo ""
  for IMAGE in $IMAGES; do
    DIGEST=$(docker buildx imagetools inspect "$IMAGE:$VERSION" --format '{{json .Manifest}}' | jq -r .digest)
    [[ "$DIGEST" =~ ^sha256:[0-9a-f]{64}$ ]] || { echo "::error::$IMAGE:$VERSION has no digest ($DIGEST)" >&2; exit 1; }
    echo "- \`docker.io/$IMAGE:$VERSION\` = \`$DIGEST\`"
  done
  echo ""
  echo "Prüfen und übernehmen: \`BRICK_TAG=$VERSION\` in \`.env\`, dann \`sh scripts/ops/check-image.sh\` (Web-App/README.md)."
  echo "Von Hand: \`cosign verify docker.io/addict85/brickinventory:$VERSION --certificate-identity https://github.com/$GITHUB_REPOSITORY/.github/workflows/docker-publish.yml@refs/heads/main --certificate-oidc-issuer https://token.actions.githubusercontent.com\`"
} >> "$NOTES"
if gh release view "v$VERSION" >/dev/null 2>&1; then
  gh release edit "v$VERSION" --notes-file "$NOTES" --latest="$LATEST"
else
  gh release create "v$VERSION" --verify-tag --title "BrickInventory $VERSION" --notes-file "$NOTES" --latest="$LATEST"
fi
