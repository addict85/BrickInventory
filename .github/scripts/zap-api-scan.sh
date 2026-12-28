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

# Should the scan end its own access, the throwaway database names the statement that did it: the server logs
# refused requests only, and the one that ended the access was answered.
psql -q "$DATABASE_URL" <<'SQL'
CREATE TABLE public.zap_ended (at timestamptz DEFAULT clock_timestamp(), statement text);
CREATE FUNCTION zap_ended() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER AS
  $$ BEGIN INSERT INTO public.zap_ended (statement) VALUES (current_query()); RETURN OLD; END $$;
CREATE TRIGGER zap_ended AFTER DELETE ON api_tokens FOR EACH ROW EXECUTE FUNCTION zap_ended();
SQL

export ZAP_AUTH_HEADER_VALUE="Bearer $token"
status=0
docker run --rm --network host -v "$work:/zap/wrk:rw" -e ZAP_AUTH_HEADER_VALUE \
  "$ZAP_IMAGE" zap-api-scan.py -t openapi.json -f openapi -c rules.tsv -I \
  -r zap-api.html -J zap-api.json \
  -z '-config scanner.maxScanDurationInMins=25 -config scanner.maxRuleDurationInMins=3' || status=$?

# An access that ended during the scan leaves nothing but 401 answers, and those look like a clean result.
if [ "$(curl -s -o /dev/null -w '%{http_code}' -H "authorization: Bearer $token" "$BASE/api/v2/auth/me")" = 401 ]; then
  echo "::error title=ZAP-API::the scan account's access ended before the scan did"
  psql "$DATABASE_URL" -c "SELECT at, statement FROM zap_ended ORDER BY at" || true
  minute=$(psql -At "$DATABASE_URL" -c "SET timezone = 'UTC'; SELECT to_char(min(at), 'YYYY-MM-DD\"T\"HH24:MI:SS') FROM zap_ended" | tail -1 || true)
  # The refused requests just before it show where in the list of operations the scan was.
  jq -r --arg m "$minute" 'select(.time < $m) | "\(.time[11:19]) \(.message[0:160])"' "$RUNNER_TEMP/server.log" | tail -40 || true
  status=1
fi

mkdir -p "$RUNNER_TEMP/zap-api"
cp "$work"/zap-api.html "$work"/zap-api.json "$RUNNER_TEMP/zap-api/" 2>/dev/null || true
# 0: clean or warnings only (-I); 1: a FAIL rule in zap-api-rules.tsv hit; anything else: ZAP broke.
exit "$status"
