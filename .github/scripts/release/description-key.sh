#!/bin/bash
# The description key lies encrypted (PEM with its own passphrase) in release-beschreibung. If
# either is missing there is no description an app would accept.
set -euo pipefail
S="$RUNNER_TEMP/keys"; (umask 077; mkdir -p "$S")
if [ -z "$BESCHREIBUNG_SCHLUESSEL" ] || [ -z "$BESCHREIBUNG_PASS" ]; then
  echo "::error title=Beschreibungsschlüssel fehlt::BESCHREIBUNG_SCHLUESSEL or BESCHREIBUNG_PASS is missing in the environment release-beschreibung (docs/ANDROID-RELEASE.md). Without it no app accepts the description. Nothing is published."
  exit 1
fi
printf '%s\n' "$BESCHREIBUNG_SCHLUESSEL" > "$S/description.pem"
printf '%s' "$BESCHREIBUNG_PASS" > "$S/pass"
if ! grep -q -- '-----BEGIN ENCRYPTED PRIVATE KEY-----' "$S/description.pem"; then
  echo "::error::BESCHREIBUNG_SCHLUESSEL is not stored encrypted in the secret; store it with its own passphrase (docs/ANDROID-RELEASE.md). Nothing is published."
  exit 1
fi
if ! openssl pkey -in "$S/description.pem" -passin "file:$S/pass" -noout 2>/dev/null; then
  echo "::error::BESCHREIBUNG_SCHLUESSEL cannot be opened with BESCHREIBUNG_PASS. Nothing is published."
  exit 1
fi
