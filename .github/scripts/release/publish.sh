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
  FREE="Eine Fassung ohne Google-Dienste gibt es zu diesem Release nicht."
else
  if [ "$#" -ne 1 ] || [ ! -f "$1" ]; then
    echo "::error::Expected exactly one signed APK of the free build in $FOSS_DIR. Nothing is published."
    exit 1
  fi
  printf '%s  %s\n' "$FOSS_SUM" "$1" | sha256sum -c -
  ATTACHED=$(basename "$1")
  FREE="Ohne Google-Dienste: \`$ATTACHED\` hängt an diesem Release (Fassung \`foss\`: Strichcodes über ZXing, keine Texterkennung, Passkeys ab Android 14). Es trägt einen eigenen Schlüssel; Android nimmt es darum nicht als Update der Play-Fassung an und umgekehrt (README, „Installieren“).
Freie Fassung SHA-256: \`$FOSS_SUM\`
Herkunft der freien Fassung: gh attestation verify $ATTACHED --repo $GITHUB_REPOSITORY --signer-workflow $GITHUB_REPOSITORY/.github/workflows/android-foss-attestation.yml"
fi
PLAY="https://play.google.com/store/apps/details?id=ch.brickinventoryapp"
TEXT="Fassung $V_NAME ($V_CODE) aus dem Etikett \`$SOURCE\` ($COMMIT), am $(date -u '+%d.%m.%Y %H:%M UTC') in Google Play eingeliefert (Track \`$TRACK\`).

Installieren und aktualisieren über Google Play: $PLAY

$FREE

App-Signaturzertifikat (Google Play signiert damit) SHA-256: \`$CERT\`
Eingeliefertes Bundle (Upload-Schlüssel) SHA-256: \`$AAB_SUM\`
Herkunft des Bundles (Artefakt \`bundle-signiert\` des Laufs $GITHUB_RUN_ID): gh attestation verify app-release.aab --repo $GITHUB_REPOSITORY --signer-workflow $GITHUB_REPOSITORY/.github/workflows/android-attestation.yml"
if ! gh release view "$SOURCE" >/dev/null 2>&1; then
  gh release create "$SOURCE" --verify-tag --latest=false --title "BrickInventory $V_NAME" --notes "$TEXT" "$@"
fi
# Also on a rerun: an immutable release keeps what it got, and it offers nothing to install but the free build.
ASSETS=$(gh release view "$SOURCE" --json assets --jq '[.assets[].name] | join(", ")')
if [ "$ASSETS" != "$ATTACHED" ]; then
  echo "::error::$SOURCE carries “${ASSETS:-nothing}” instead of exactly ${ATTACHED:-nothing}. Delete that release and set a new tag."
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
  echo "| Freie Fassung | ${ATTACHED:-keine} |"
  echo ""
  echo "Installiert wird über Google Play: $PLAY${ATTACHED:+, ohne Google-Dienste mit dem angehängten APK}."
} >> "$GITHUB_STEP_SUMMARY"
