#!/bin/bash
# Signs exactly the built app bundle with the upload key and hands on only the result, never a key.
# No APK is signed here: Google Play re-signs the bundle; the free build has its own key (.github/scripts/foss).
# Env: REAL, UPLOAD_EXPECTED; writes sum_bundle.
set -euo pipefail
IN_DIR="$RUNNER_TEMP/input"
OUT_DIR="$RUNNER_TEMP/output"
mkdir -p "$OUT_DIR/apk/release" "$OUT_DIR/bundle/release"
AAB="$OUT_DIR/bundle/release/app-release.aab"
S="$RUNNER_TEMP/keys"
trap 'rm -rf "$S"' EXIT
install -m 644 "$IN_DIR/bundle/release/app-release.aab" "$AAB"
KS_PASS=$(cat "$S/upload_ks_pass"); KEY_PASS=$(cat "$S/upload_key_pass"); KEY_ALIAS=$(cat "$S/upload_alias")
export KS_PASS KEY_PASS
jarsigner -keystore "$S/upload.jks" -storepass:env KS_PASS -keypass:env KEY_PASS "$AAB" "$KEY_ALIAS" >/dev/null
if ! jarsigner -verify "$AAB" | grep -q '^jar verified'; then
  echo "::error::The app bundle is not (validly) signed. Nothing is published."
  exit 1
fi
# versionCode and versionName travel with the bundle for the Play upload and the release record.
install -m 644 "$IN_DIR/apk/release/output-metadata.json" "$OUT_DIR/apk/release/output-metadata.json"

# A swapped keystore in the environment shows here, not only as a rejected upload in Play.
CERT=$(keytool -printcert -jarfile "$AAB" | sed -nE 's/^[[:space:]]*SHA256: ([0-9A-F:]+)$/\1/p' | head -1 | tr -d ':' | tr 'A-F' 'a-f')
if [ -z "$CERT" ]; then
  echo "::error::The certificate of the app bundle could not be read. Nothing is signed."
  exit 1
fi
EXPECTED=$(printf '%s' "${UPLOAD_EXPECTED:-}" | tr -d ': ' | tr 'A-F' 'a-f')
if [ "$REAL" = true ] && [ -n "$EXPECTED" ] && [ "$CERT" != "$EXPECTED" ]; then
  echo "::error::The app bundle carries the certificate $CERT, stored is ANDROID_UPLOAD_ZERT_SHA256=$EXPECTED. Nothing is signed."
  exit 1
fi
echo "Bundle signed with the upload certificate $CERT."
echo "sum_bundle=$(sha256sum "$AAB" | cut -d' ' -f1)" >> "$GITHUB_OUTPUT"
