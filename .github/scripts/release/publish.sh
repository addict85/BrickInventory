#!/bin/bash
# Records a delivered version as the release of tag SOURCE (COMMIT). Its one attachment is the free build
# (distribution foss) from FOSS_DIR, signed with its own key and attested; checked against FOSS_SUM here. An
# empty FOSS_SUM means that no free build was signed (sign-apk.sh): then the release carries no attachment.
# Never marked Latest: that badge belongs to the web app (docker/github-release.sh). Its releases carry no
# attachment, so the former link /releases/latest/download/BrickInventory.apk still ends in a 404.
# Runs in Android-App with write access, so it uses no tool from the repository.
set -euo pipefail
META=app/build/outputs/apk/release/output-metadata.json
# The certificate devices see after Play's re-signing; the server's key attestation expects it. The file also
# lists former keys, so the marked line counts and not the position.
CERT=$(sed -nE 's/^([0-9a-f]{64})[[:space:]]+# play$/\1/p' tools/release-certificate.sha256)
if ! printf '%s' "$CERT" | grep -Exq '[0-9a-f]{64}'; then
  echo "::error::tools/release-certificate.sha256 marks no single line with # play. Nothing is published."
  exit 1
fi
V_CODE=$(jq -r '.elements[0].versionCode' "$META")
V_NAME=$(jq -r '.elements[0].versionName' "$META")
if ! printf '%s' "$V_CODE" | grep -Eq '^[0-9]+$' || [ -z "$V_NAME" ] || [ "$V_NAME" = null ]; then
  echo "::error::versionCode “$V_CODE” or versionName “$V_NAME” from $META is unusable."
  exit 1
fi
set -- "$FOSS_DIR"/BrickInventory-foss-*.apk
if [ -z "$FOSS_SUM" ]; then
  if [ -e "$1" ]; then
    echo "::error::$1 is there, but the signing job reported no checksum. Nothing is published."
    exit 1
  fi
  set --
  ATTACHED=""
  FREE="This release has no version without Google services."
else
  if [ "$#" -ne 1 ] || [ ! -f "$1" ]; then
    echo "::error::Expected exactly one signed APK of the free build in $FOSS_DIR. Nothing is published."
    exit 1
  fi
  printf '%s  %s\n' "$FOSS_SUM" "$1" | sha256sum -c -
  ATTACHED=$(basename "$1")
  FREE="Without Google services: \`$ATTACHED\` is attached to this release (distribution \`foss\`: barcodes via ZXing, no text recognition, passkeys from Android 14). It carries its own key, so Android does not accept it as an update of the Play version, nor the other way round (README, “Installing”).
Free version SHA-256: \`$FOSS_SUM\`
Provenance of the free version: gh attestation verify $ATTACHED --repo $GITHUB_REPOSITORY --signer-workflow $GITHUB_REPOSITORY/.github/workflows/android-foss-attestation.yml"
fi
PLAY="https://play.google.com/store/apps/details?id=ch.brickinventoryapp"
TEXT="Version $V_NAME ($V_CODE) from the tag \`$SOURCE\` ($COMMIT), delivered to Google Play on $(date -u '+%Y-%m-%d %H:%M UTC') (track \`$TRACK\`).

Install and update through Google Play: $PLAY

$FREE

App signing certificate (Google Play signs with it) SHA-256: \`$CERT\`
Delivered bundle (upload key) SHA-256: \`$AAB_SUM\`
Provenance of the bundle (artifact \`bundle-signiert\` of run $GITHUB_RUN_ID): gh attestation verify app-release.aab --repo $GITHUB_REPOSITORY --signer-workflow $GITHUB_REPOSITORY/.github/workflows/android-attestation.yml"
if ! gh release view "$SOURCE" >/dev/null 2>&1; then
  gh release create "$SOURCE" --verify-tag --latest=false --title "BrickInventory $V_NAME" --notes "$TEXT" "$@"
fi
# Also on a rerun: an immutable release keeps what it got, and it offers nothing to install but the free build.
ASSETS=$(gh release view "$SOURCE" --json assets --jq '[.assets[].name] | join(", ")')
if [ "$ASSETS" != "$ATTACHED" ]; then
  echo "::error::$SOURCE carries “${ASSETS:-nothing}” instead of exactly ${ATTACHED:-nothing}. Delete that release and set a new tag."
  exit 1
fi
# The name says nothing about the build: a rerun signs another APK of the same name, and the attestation is made for
# that one. An older attachment would fail `gh attestation verify` at the user's.
if [ -n "$ATTACHED" ]; then
  KEPT=$(gh release download "$SOURCE" --pattern "$ATTACHED" --output - | sha256sum | cut -d' ' -f1)
  if [ "$KEPT" != "$FOSS_SUM" ]; then
    echo "::error::$ATTACHED at $SOURCE has SHA-256 $KEPT instead of $FOSS_SUM. Delete that release and set a new tag."
    exit 1
  fi
fi
{
  echo "## Release entry"
  echo ""
  echo "| | |"
  echo "| --- | --- |"
  echo "| Version | $V_CODE ($V_NAME) |"
  echo "| Built from | \`$SOURCE\` ($COMMIT) |"
  echo "| Bundle SHA-256 | \`$AAB_SUM\` |"
  echo ""
  echo "| Free version | ${ATTACHED:-none} |"
  echo ""
  echo "Installed through Google Play: $PLAY${ATTACHED:+, without Google services with the attached APK}."
} >> "$GITHUB_STEP_SUMMARY"
