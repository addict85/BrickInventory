#!/bin/bash
# Writes the upload key from the environment's secrets (passed as env) into a 0700 folder; only the step
# that runs this names the secrets, and only in the environment release. The app signing key is never
# read here: without the upload key nothing is signed, rather than falling back to the app key.
set -euo pipefail
if [ -z "${UPLOAD_BASE64:-}" ] || [ -z "${UPLOAD_KS_PASS:-}" ] || [ -z "${UPLOAD_ALIAS:-}" ] || [ -z "${UPLOAD_PASS:-}" ]; then
  echo "::error title=Upload-Schlüssel fehlt::UPLOAD_KEYSTORE_BASE64, UPLOAD_KEYSTORE_PASSWORT, UPLOAD_KEY_ALIAS or UPLOAD_KEY_PASSWORT is missing in the environment release. The app bundle is signed only with the upload key, never with the app signing key (docs/ANDROID-RELEASE.md, step 8). Nothing is signed."
  exit 1
fi
S="$RUNNER_TEMP/keys"; (umask 077; mkdir -p "$S")
printf '%s' "$UPLOAD_BASE64" | base64 -d > "$S/upload.jks"
printf '%s' "$UPLOAD_KS_PASS" > "$S/upload_ks_pass"; printf '%s' "$UPLOAD_PASS" > "$S/upload_key_pass"
printf '%s' "$UPLOAD_ALIAS" > "$S/upload_alias"
