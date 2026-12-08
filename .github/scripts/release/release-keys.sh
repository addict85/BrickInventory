#!/bin/bash
# Writes the release keys from the environment's secrets (passed as env) into a 0700 folder; only
# the step that runs this names the secrets, and only in the environment release.
set -euo pipefail
if [ -z "$KEYSTORE_BASE64" ] || [ -z "$KS_PASS" ] || [ -z "$KEY_ALIAS" ] || [ -z "$KEY_PASS" ]; then
  echo "::error::Signing secrets are missing (KEYSTORE_BASE64, KEYSTORE_PASSWORT, KEY_ALIAS, KEY_PASSWORT) — they belong in the environment release; delete repository secrets of the same name. Without a signature nothing is published."
  exit 1
fi
S="$RUNNER_TEMP/keys"; (umask 077; mkdir -p "$S")
printf '%s' "$KEYSTORE_BASE64" | base64 -d > "$S/signing.jks"
printf '%s' "$KS_PASS" > "$S/ks_pass"; printf '%s' "$KEY_PASS" > "$S/key_pass"; printf '%s' "$KEY_ALIAS" > "$S/alias"
if [ "$BUNDLE_KEY" = upload ]; then
  if [ -z "$UPLOAD_BASE64" ] || [ -z "$UPLOAD_KS_PASS" ] || [ -z "$UPLOAD_ALIAS" ] || [ -z "$UPLOAD_PASS" ]; then
    echo "::error::The app bundle is signed with the upload key (default since Play App Signing; ANDROID_AAB_SCHLUESSEL=app is the way back), but UPLOAD_KEYSTORE_BASE64, UPLOAD_KEYSTORE_PASSWORT, UPLOAD_KEY_ALIAS or UPLOAD_KEY_PASSWORT is missing in the environment release. Nothing is signed."
    exit 1
  fi
  printf '%s' "$UPLOAD_BASE64" | base64 -d > "$S/upload.jks"
  printf '%s' "$UPLOAD_KS_PASS" > "$S/upload_ks_pass"; printf '%s' "$UPLOAD_PASS" > "$S/upload_key_pass"
  printf '%s' "$UPLOAD_ALIAS" > "$S/upload_alias"
fi
