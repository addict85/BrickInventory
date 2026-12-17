#!/bin/bash
# Writes the upload key into a 0700 folder: in the release (REAL=true) from the environment's secrets
# (passed as env), otherwise a throwaway probe key. The app signing key is never read here and never
# lies in GitHub; Google Play holds it. Without the upload key nothing is signed.
set -euo pipefail
S="$RUNNER_TEMP/keys"; (umask 077; mkdir -p "$S")
if [ "${REAL:-}" != true ]; then
  P=probe-$RANDOM$RANDOM
  keytool -genkeypair -keystore "$S/upload.jks" -storepass "$P" -keypass "$P" \
    -alias probe -keyalg RSA -keysize 2048 -validity 1 -dname "CN=Probe upload" >/dev/null
  printf '%s' "$P" > "$S/upload_ks_pass"; printf '%s' "$P" > "$S/upload_key_pass"; printf probe > "$S/upload_alias"
  exit 0
fi
if [ -z "${UPLOAD_BASE64:-}" ] || [ -z "${UPLOAD_KS_PASS:-}" ] || [ -z "${UPLOAD_ALIAS:-}" ] || [ -z "${UPLOAD_PASS:-}" ]; then
  echo "::error title=Upload-Schlüssel fehlt::UPLOAD_KEYSTORE_BASE64, UPLOAD_KEYSTORE_PASSWORT, UPLOAD_KEY_ALIAS or UPLOAD_KEY_PASSWORT is missing in the environment release. The app bundle is signed only with the upload key (docs/ANDROID-RELEASE.md, step 6). Nothing is signed."
  exit 1
fi
printf '%s' "$UPLOAD_BASE64" | base64 -d > "$S/upload.jks"
printf '%s' "$UPLOAD_KS_PASS" > "$S/upload_ks_pass"; printf '%s' "$UPLOAD_PASS" > "$S/upload_key_pass"
printf '%s' "$UPLOAD_ALIAS" > "$S/upload_alias"
