#!/bin/bash
# Authenticated ZAP API scan against the server started by zap-server.sh (run in Web-App): a
# throwaway account with sample stock, its app token as Bearer header on every request ZAP sends
# (ZAP_AUTH_HEADER_VALUE, applied by ZAP's replacer), the operations from docs/openapi-v2.json.
# ZAP_IMAGE names the pinned image. Reports land in $RUNNER_TEMP/zap-api.
set -euo pipefail
: "${ZAP_IMAGE:?ZAP_IMAGE missing}"
BASE=http://localhost:3000
USER_NAME=zap-api
password=$(openssl rand -hex 24)
echo "::add-mask::$password"

PROFILE_USER=$USER_NAME PROFILE_PASSWORD=$password node scripts/ops/profile-account.js
body=$(jq -n --arg u "$USER_NAME" --arg p "$password" '{username: $u, password: $p, label: "ZAP"}')
token=$(curl -fsS -H 'content-type: application/json' --data "$body" "$BASE/api/v2/auth/login" | jq -r '.token // empty')
if [ -z "$token" ]; then
  echo "::error title=ZAP-API::the scan account got no token"
  exit 1
fi
echo "::add-mask::$token"
# Without the header every operation would only show the 401: a scan that tests nothing.
test "$(curl -s -o /dev/null -w '%{http_code}' -H "authorization: Bearer $token" "$BASE/api/v2/auth/me")" = 200

work=$(mktemp -d)
chmod 777 "$work"
node ../.github/scripts/zap-openapi.js docs/openapi-v2.json "$work/openapi.json" "$BASE"
cp ../.github/zap-api-rules.tsv "$work/rules.tsv"

# Which moment ended the access, should the scan end it: the check below reads the server log around it.
( while [ "$(curl -s -o /dev/null -w '%{http_code}' -H "authorization: Bearer $token" "$BASE/api/v2/auth/me")" != 401 ]; do
    sleep 2
  done
  date -u +%Y-%m-%dT%H:%M > "$work/ended" ) &
watch=$!

export ZAP_AUTH_HEADER_VALUE="Bearer $token"
status=0
docker run --rm --network host -v "$work:/zap/wrk:rw" -e ZAP_AUTH_HEADER_VALUE \
  "$ZAP_IMAGE" zap-api-scan.py -t openapi.json -f openapi -c rules.tsv -I \
  -r zap-api.html -J zap-api.json \
  -z '-config scanner.maxScanDurationInMins=25 -config scanner.maxRuleDurationInMins=3' || status=$?

kill "$watch" 2>/dev/null || true
# An access that ended during the scan leaves nothing but 401 answers, and those look like a clean result.
if [ "$(curl -s -o /dev/null -w '%{http_code}' -H "authorization: Bearer $token" "$BASE/api/v2/auth/me")" = 401 ]; then
  echo "::error title=ZAP-API::the scan account's access ended before the scan did"
  echo "ended at $(cat "$work/ended" 2>/dev/null); accesses and server log of that minute:"
  psql "$DATABASE_URL" -c "SELECT user_id, label, created_at, expires_at, hard_expires_at, replaced_by IS NOT NULL AS replaced FROM api_tokens" || true
  psql "$DATABASE_URL" -c "SELECT id, username, is_active FROM users" || true
  grep -F "\"time\":\"$(cat "$work/ended" 2>/dev/null)" "$RUNNER_TEMP/server.log" \
    | jq -r '.message[0:200]' | uniq -c | head -80 || true
  status=1
fi

mkdir -p "$RUNNER_TEMP/zap-api"
cp "$work"/zap-api.html "$work"/zap-api.json "$RUNNER_TEMP/zap-api/" 2>/dev/null || true
# 0: clean or warnings only (-I); 1: a FAIL rule in zap-api-rules.tsv hit; anything else: ZAP broke.
exit "$status"
