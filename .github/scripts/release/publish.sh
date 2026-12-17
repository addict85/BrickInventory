#!/bin/bash
# Records a delivered version as the release of tag SOURCE (COMMIT): notes only, no attachment. The
# app is installed only from Google Play; an APK here would be a second, unchecked way onto devices.
# Marked Latest, so the former link /releases/latest/download/BrickInventory.apk ends in a 404 rather
# than an outdated APK. Runs in Android-App with write access, so it uses no tool from the repository.
set -euo pipefail
META=app/build/outputs/apk/release/output-metadata.json
# The certificate devices see after Play's re-signing; the server's key attestation expects it.
CERT=$(grep -Eo '^[0-9a-f]{64}' tools/release-certificate.sha256 | head -1)
V_CODE=$(jq -r '.elements[0].versionCode' "$META")
V_NAME=$(jq -r '.elements[0].versionName' "$META")
if ! printf '%s' "$V_CODE" | grep -Eq '^[0-9]+$' || [ -z "$V_NAME" ] || [ "$V_NAME" = null ]; then
  echo "::error::versionCode “$V_CODE” or versionName “$V_NAME” from $META is unusable."
  exit 1
fi
PLAY="https://play.google.com/store/apps/details?id=ch.brickinventoryapp"
TEXT="Fassung $V_NAME ($V_CODE) aus dem Etikett \`$SOURCE\` ($COMMIT), am $(date -u '+%d.%m.%Y %H:%M UTC') in Google Play eingeliefert (Track \`$TRACK\`).

Installieren und aktualisieren nur über Google Play: $PLAY
Diese Release trägt bewusst kein APK.

App-Signaturzertifikat (Google Play signiert damit) SHA-256: \`$CERT\`
Eingeliefertes Bundle (Upload-Schlüssel) SHA-256: \`$AAB_SUM\`
Herkunft des Bundles (Artefakt \`bundle-signiert\` des Laufs $GITHUB_RUN_ID): gh attestation verify app-release.aab --repo $GITHUB_REPOSITORY --signer-workflow $GITHUB_REPOSITORY/.github/workflows/android-attestation.yml"
if ! gh release view "$SOURCE" >/dev/null 2>&1; then
  gh release create "$SOURCE" --verify-tag --latest --title "BrickInventory $V_NAME" --notes "$TEXT"
fi
# Also on a rerun: an immutable release keeps what it got, and it must not offer anything to install.
ASSETS=$(gh release view "$SOURCE" --json assets --jq '[.assets[].name] | join(", ")')
if [ -n "$ASSETS" ]; then
  echo "::error::$SOURCE carries attachments ($ASSETS); the app is distributed only through Google Play. Delete that release and set a new tag."
  exit 1
fi
{
  echo "## Release-Eintrag"
  echo ""
  echo "| | |"
  echo "| --- | --- |"
  echo "| Fassung | $V_CODE ($V_NAME) |"
  echo "| Gebaut aus | \`$SOURCE\` ($COMMIT) |"
  echo "| Bundle SHA-256 | \`$AAB_SUM\` |"
  echo ""
  echo "Installiert wird nur über Google Play: $PLAY"
} >> "$GITHUB_STEP_SUMMARY"
