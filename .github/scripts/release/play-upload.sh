#!/bin/bash
# Delivers the signed bundle to Google Play (Android Publisher API) with the files of play-key.sh.
# Play holds the versions, so it is the measure: a versionCode at or below the highest on any track
# stops the edit uncommitted, except the same code already on TRACK (a rerun). Env: PACKAGE, TRACK,
# STATUS, BUNDLE, META.
set -euo pipefail
S="$RUNNER_TEMP/play"
# A failing curl ends the script with set -e; the key must not outlive it on the runner.
trap 'rm -f "$S/key.pem" "$S/account.json"' EXIT
V_CODE=$(jq -r '.elements[0].versionCode' "$META")
if ! printf '%s' "$V_CODE" | grep -Eq '^[0-9]+$'; then
  echo "::error::versionCode from $META is \"$V_CODE\", not a number. Nothing is delivered."
  exit 1
fi

b64url() { base64 -w0 | tr '+/' '-_' | tr -d '='; }
NOW=$(date +%s)
HEADER=$(printf '{"alg":"RS256","typ":"JWT"}' | b64url)
CLAIMS=$(jq -cn --arg iss "$(jq -r .client_email "$S/account.json")" --arg aud "$(jq -r .token_uri "$S/account.json")" \
  --argjson iat "$NOW" --argjson exp "$((NOW + 600))" \
  '{iss:$iss, scope:"https://www.googleapis.com/auth/androidpublisher", aud:$aud, iat:$iat, exp:$exp}' | b64url)
SIG=$(printf '%s.%s' "$HEADER" "$CLAIMS" | openssl dgst -sha256 -sign "$S/key.pem" | b64url)
TOKEN=$(curl -fsS "$(jq -r .token_uri "$S/account.json")" \
  -d grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer -d "assertion=$HEADER.$CLAIMS.$SIG" | jq -r .access_token)
rm -f "$S/key.pem" "$S/account.json"; echo "::add-mask::$TOKEN"
API="https://androidpublisher.googleapis.com/androidpublisher/v3/applications/$PACKAGE"; AUTH="Authorization: Bearer $TOKEN"

# --fail-with-body: Google's 400 names the reason; the token request keeps -f, its body holds the token.
EDIT=$(curl -sS --fail-with-body -X POST -H "$AUTH" "$API/edits" | jq -r .id)
drop() { curl -sS -X DELETE -H "$AUTH" "$API/edits/$EDIT" > /dev/null || true; }
TRACKS=$(curl -sS --fail-with-body -H "$AUTH" "$API/edits/$EDIT/tracks")
if ! printf '%s' "$TRACKS" | jq -e --arg t "$TRACK" 'any(.tracks[]?; .track == $t)' > /dev/null; then
  drop
  echo "::error title=Google Play::Track “$TRACK” unknown. Available: $(printf '%s' "$TRACKS" | jq -r '[.tracks[]?.track] | join(", ")') (variable PLAY_TRACK)."
  exit 1
fi
if printf '%s' "$TRACKS" | jq -e --arg t "$TRACK" --arg c "$V_CODE" \
     'any(.tracks[]? | select(.track == $t) | .releases[]?.versionCodes[]?; . == $c)' > /dev/null; then
  drop
  echo "::notice title=Google Play::versionCode $V_CODE is already on the track $TRACK; nothing delivered again."
  exit 0
fi
HIGHEST=$(printf '%s' "$TRACKS" | jq '[.tracks[]?.releases[]?.versionCodes[]? | tonumber] | max // 0')
if [ "$V_CODE" -le "$HIGHEST" ]; then
  drop
  echo "::error title=Google Play::versionCode $V_CODE is not above $HIGHEST, the highest in Google Play. An older state of main is not delivered."
  exit 1
fi

CODE=$(curl -sS --fail-with-body -X POST -H "$AUTH" -H 'Content-Type: application/octet-stream' \
  --data-binary "@$BUNDLE" \
  "https://androidpublisher.googleapis.com/upload/androidpublisher/v3/applications/$PACKAGE/edits/$EDIT/bundles?uploadType=media" | jq -r .versionCode)
if [ "$CODE" != "$V_CODE" ]; then
  drop
  echo "::error title=Google Play::Play read versionCode $CODE from the bundle, the build named $V_CODE. Nothing is delivered."
  exit 1
fi
jq -n --arg t "$TRACK" --arg c "$CODE" --arg s "$STATUS" '{track:$t, releases:[{versionCodes:[$c], status:$s}]}' \
  | curl -sS --fail-with-body -X PUT -H "$AUTH" -H 'Content-Type: application/json' --data @- "$API/edits/$EDIT/tracks/$TRACK" | jq -c .
curl -sS --fail-with-body -X POST -H "$AUTH" "$API/edits/$EDIT:commit" | jq -c '{id}'
printf '## Google Play\nversionCode %s delivered to the track `%s` (status `%s`).\n' "$CODE" "$TRACK" "$STATUS" >> "$GITHUB_STEP_SUMMARY"
