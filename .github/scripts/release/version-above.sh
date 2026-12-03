#!/bin/bash
# A tag on an older commit of main would bring an older state as “newest APK” to every new
# installation; versionCode counts the commits. Compared with the release marked “Latest”;
# transition: up to android-v2026.11.12.1 none carries a description, then apk-neuste counts.
set -euo pipefail
V_CODE=$(jq -r '.elements[0].versionCode' app/build/outputs/apk/release/output-metadata.json)
if ! LATEST=$(gh api "repos/$GITHUB_REPOSITORY/releases/latest" --jq .tag_name) || [ -z "$LATEST" ]; then
  echo "::error::The release marked “Latest” could not be read. Nothing is published."
  exit 1
fi
OLD="$RUNNER_TEMP/version-old.json"
if gh release download "$LATEST" --repo "$GITHUB_REPOSITORY" -p version-signiert.json -O "$RUNNER_TEMP/old.json" --clobber ||
   gh release download apk-neuste --repo "$GITHUB_REPOSITORY" -p version-signiert.json -O "$RUNNER_TEMP/old.json" --clobber; then
  jq -r .daten "$RUNNER_TEMP/old.json" | base64 -d > "$OLD"
elif ! gh release download apk-neuste --repo "$GITHUB_REPOSITORY" -p version.json -O "$OLD" --clobber; then
  OLD=-
fi
if ! python3 tools/release-check.py version "$OLD" "$V_CODE" "$COMMIT"; then
  echo "::error::versionCode $V_CODE is not above the published APK. Nothing is published."
  exit 1
fi
