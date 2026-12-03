#!/bin/bash
# Signs version-daten.json with the description key; one key signs only one purpose. Outside the
# release (REAL != true) with a throwaway key. Writes sum_description.
set -euo pipefail
A="$RUNNER_TEMP/output"
S="$RUNNER_TEMP/keys"
trap 'rm -rf "$S"' EXIT
if [ "$REAL" != true ]; then
  (umask 077; mkdir -p "$S")
  printf 'probe-%s' "$RANDOM$RANDOM" > "$S/pass"
  openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -aes256 -pass "file:$S/pass" -out "$S/description.pem"
fi
openssl dgst -sha256 -sign "$S/description.pem" -passin "file:$S/pass" -out "$S/description.sig" "$A/version-daten.json"
openssl pkey -in "$S/description.pem" -passin "file:$S/pass" -pubout -out "$A/description-key.pem"
jq -n --arg data "$(base64 -w0 "$A/version-daten.json")" --arg dsig "$(base64 -w0 "$S/description.sig")" \
      '{daten:$data, beschreibungssignatur:$dsig}' \
      > "$A/version-signiert.json"
echo "sum_description=$(sha256sum "$A/version-signiert.json" | cut -d' ' -f1)" >> "$GITHUB_OUTPUT"
