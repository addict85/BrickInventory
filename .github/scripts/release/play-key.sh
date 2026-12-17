#!/bin/bash
# Writes the Play service account from the secret (env ACCOUNT) into a 0700 folder; only the step that
# runs this names the secret. Google Play is the only way the app is distributed, so a release without
# the account stops here instead of ending green with nothing delivered.
set -euo pipefail
if [ -z "${ACCOUNT:-}" ]; then
  echo "::error title=Google Play::PLAY_SERVICE_ACCOUNT_JSON is missing in the environment release (docs/ANDROID-RELEASE.md, step 7). The app is distributed only through Google Play; nothing is delivered."
  exit 1
fi
S="$RUNNER_TEMP/play"; (umask 077; mkdir -p "$S"; printf '%s' "$ACCOUNT" > "$S/account.json")
if ! jq -e '(.client_email | type == "string") and (.token_uri | type == "string") and (.private_key | type == "string")' \
     "$S/account.json" >/dev/null 2>&1; then
  rm -rf "$S"
  echo "::error title=Google Play::PLAY_SERVICE_ACCOUNT_JSON is not the JSON key of a service account (client_email, token_uri, private_key). Nothing is delivered."
  exit 1
fi
(umask 077; jq -r .private_key "$S/account.json" > "$S/key.pem")
