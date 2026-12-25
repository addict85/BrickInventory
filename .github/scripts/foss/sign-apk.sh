#!/bin/bash
# Signs the unsigned APK of the free build (distribution foss) with its own key, never the upload key: the
# APK is a second way onto devices beside Google Play, which keeps its own app key. Only the bytes the build
# job measured are signed, and the certificate must be the one stored as ANDROID_FOSS_CERT_SHA256.
# Env: FOSS_BASE64, FOSS_KS_PASS, FOSS_ALIAS, FOSS_PASS (environment release), EXPECTED_CERT, IN_SUM.
# With none of them set the maintainer offers no free build: nothing is signed and sum_apk stays unset. With only
# some set the run fails, so a key that got lost never drops the free build unnoticed.
# Writes $RUNNER_TEMP/foss-out/BrickInventory-foss-<versionName>.apk and the outputs sum_apk and file.
set -euo pipefail
IN="$RUNNER_TEMP/foss-in"
OUT="$RUNNER_TEMP/foss-out"
S="$RUNNER_TEMP/foss-key"
(umask 077; mkdir -p "$S")
trap 'rm -rf "$S"' EXIT
printf '%s' "$IN_SUM" | grep -Eq '^[0-9a-f]{64}$' || { echo "::error::The build job reported no checksum. Nothing is signed."; exit 1; }
printf '%s  %s\n' "$IN_SUM" "$IN/app-release-unsigned.apk" | sha256sum -c -
if [ -z "${FOSS_BASE64:-}${FOSS_KS_PASS:-}${FOSS_ALIAS:-}${FOSS_PASS:-}${EXPECTED_CERT:-}" ]; then
  echo "::notice title=Keine freie Fassung::No key of the free build is stored in the environment release (docs/RELEASING.md): this version ships through Google Play only."
  exit 0
fi
if [ -z "${FOSS_BASE64:-}" ] || [ -z "${FOSS_KS_PASS:-}" ] || [ -z "${FOSS_ALIAS:-}" ] || [ -z "${FOSS_PASS:-}" ]; then
  echo "::error title=Schlüssel der freien Fassung fehlt::FOSS_KEYSTORE_BASE64, FOSS_KEYSTORE_PASSWORD, FOSS_KEY_ALIAS or FOSS_KEY_PASSWORD is missing in the environment release (docs/RELEASING.md). Nothing is signed."
  exit 1
fi
EXPECTED=$(printf '%s' "${EXPECTED_CERT:-}" | tr -d ': ' | tr 'A-F' 'a-f')
if ! printf '%s' "$EXPECTED" | grep -Eq '^[0-9a-f]{64}$'; then
  echo "::error::The variable ANDROID_FOSS_CERT_SHA256 is missing or malformed: without it a swapped key would sign unnoticed. Nothing is signed."
  exit 1
fi
NAME=$(jq -r '.elements[0].versionName' "$IN/output-metadata.json")
printf '%s' "$NAME" | grep -Eq '^[0-9A-Za-z._-]{1,64}$' || { echo "::error::Unusable versionName “$NAME”."; exit 1; }
printf '%s' "$FOSS_BASE64" | base64 -d > "$S/foss.jks"
BUILD_TOOLS=$(find "$ANDROID_HOME/build-tools" -mindepth 1 -maxdepth 1 -type d | sort -V | tail -1)
FILE="BrickInventory-foss-$NAME.apk"
mkdir -p "$OUT"
export FOSS_KS_PASS FOSS_PASS
# As the Gradle signature (AppRelease.kt): no v1, which no device from minSdk 30 checks; v3 for a later rotation.
"$BUILD_TOOLS/apksigner" sign --ks "$S/foss.jks" --ks-pass env:FOSS_KS_PASS --ks-key-alias "$FOSS_ALIAS" \
  --key-pass env:FOSS_PASS --v1-signing-enabled false --v2-signing-enabled true --v3-signing-enabled true \
  --out "$OUT/$FILE" "$IN/app-release-unsigned.apk"
rm -f "$OUT/$FILE.idsig"
CERT=$("$BUILD_TOOLS/apksigner" verify --print-certs "$OUT/$FILE" | sed -n 's/^Signer #1 certificate SHA-256 digest: //p' | head -1)
if [ "$CERT" != "$EXPECTED" ]; then
  echo "::error::The APK carries the certificate ${CERT:-none}, stored is ANDROID_FOSS_CERT_SHA256=$EXPECTED. Nothing is published."
  exit 1
fi
{ echo "sum_apk=$(sha256sum "$OUT/$FILE" | cut -d' ' -f1)"; echo "file=$FILE"; } >> "$GITHUB_OUTPUT"
echo "Freie Fassung $FILE signiert, Zertifikat $CERT." >> "$GITHUB_STEP_SUMMARY"
