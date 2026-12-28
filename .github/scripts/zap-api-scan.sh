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
# The list of sets, not auth/me: that one also answers an account held back, for example for want of a second factor.
opens() { test "$(curl -s -o /dev/null -w '%{http_code}' -H "authorization: Bearer $token" "$BASE/api/v2/sets")" = 200; }
if ! opens; then
  echo "::error title=ZAP-API::the scan account does not reach the collection"
  exit 1
fi

work=$(mktemp -d)
chmod 777 "$work"
cp ../.github/zap-api-rules.tsv "$work/rules.tsv"

# ZAP also calls paths the description leaves out, the logout among them. In this throwaway database an access
# therefore cannot be deleted; otherwise everything after that call would only test the 401.
psql -q -v ON_ERROR_STOP=1 "$DATABASE_URL" <<'SQL'
CREATE FUNCTION public.zap_keeps_access() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END $$;
CREATE TRIGGER zap_keeps_access BEFORE DELETE ON api_tokens FOR EACH ROW EXECUTE FUNCTION public.zap_keeps_access();
-- One account sends thousands of requests within minutes: the throttle would answer nearly all of them with 429.
CREATE FUNCTION public.zap_unthrottled() RETURNS trigger LANGUAGE plpgsql AS
  $$ BEGIN NEW.units := 0; NEW.jobs := 0; NEW.last_allowed := true; RETURN NEW; END $$;
CREATE TRIGGER zap_unthrottled BEFORE INSERT OR UPDATE ON api_budget FOR EACH ROW EXECUTE FUNCTION public.zap_unthrottled();
SQL

export ZAP_AUTH_HEADER_VALUE="Bearer $token"
status=0
# Two parts, both always run: the uploads with one request at a time (why: zap-openapi.js), everything else in parallel.
scan() {
  local part=$1 minutes=$2 options=${3:-} result=0
  node ../.github/scripts/zap-openapi.js docs/openapi-v2.json "$work/openapi-$part.json" "$BASE" "$part"
  echo "ZAP API, part $part:"
  docker run --rm --network host -v "$work:/zap/wrk:rw" -e ZAP_AUTH_HEADER_VALUE \
    "$ZAP_IMAGE" zap-api-scan.py -t "openapi-$part.json" -f openapi -c rules.tsv -I -P 18090 \
    -r "zap-api-$part.html" -J "zap-api-$part.json" \
    -z "$options -config scanner.maxScanDurationInMins=$minutes -config scanner.maxRuleDurationInMins=3" ||
    result=$?
  [ "$result" -eq 0 ] || status=$result
}
scan rest 25
scan uploads 15 '-config scanner.threadPerHost=1'

# An access lost during the scan leaves nothing but refusals, and those look like a clean result.
if ! opens; then
  echo "::error title=ZAP-API::the scan account lost its access before the scan ended"
  status=1
fi

mkdir -p "$RUNNER_TEMP/zap-api"
cp "$work"/zap-api-*.html "$work"/zap-api-*.json "$RUNNER_TEMP/zap-api/" 2>/dev/null || true
# 0: clean or warnings only (-I); 1: a FAIL rule in zap-api-rules.tsv hit; anything else: ZAP broke.
exit "$status"
