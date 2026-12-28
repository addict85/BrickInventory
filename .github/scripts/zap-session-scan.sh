#!/bin/bash
# Signed-in ZAP baseline over the web pages, against the server started by zap-server.sh (run in
# Web-App): a throwaway account's browser session cookie on every request ZAP sends (ZAP_AUTH_HEADER
# Cookie, applied by ZAP's replacer), spider and passive rules as in the anonymous baseline,
# .github/zap-rules.tsv. ZAP_IMAGE names the pinned image. Reports land in $RUNNER_TEMP/zap-web.
set -euo pipefail
: "${ZAP_IMAGE:?ZAP_IMAGE missing}"
BASE=http://localhost:3000
USER_NAME=zap-web
password=$(openssl rand -hex 24)
echo "::add-mask::$password"

PROFILE_USER=$USER_NAME PROFILE_PASSWORD=$password node scripts/ops/profile-account.js
body=$(jq -n --arg u "$USER_NAME" --arg p "$password" '{username: $u, password: $p, without_token: true}')
jar=$(mktemp)
curl -fsS -c "$jar" -H 'content-type: application/json' --data "$body" "$BASE/api/v2/auth/login" > /dev/null
# Netscape cookie file: HttpOnly cookies carry the prefix #HttpOnly_, name and value are fields 6 and 7.
cookie=$(sed 's/^#HttpOnly_//' "$jar" | awk '!/^#/ && NF >= 7 { printf "%s%s=%s", sep, $6, $7; sep = "; " }')
if [ -z "$cookie" ]; then
  echo "::error title=ZAP-Web::the scan account got no session cookie"
  exit 1
fi
echo "::add-mask::$cookie"
# Without the session every page would only show the sign-in: a scan that tests nothing.
test "$(curl -fsS -H "cookie: $cookie" "$BASE/api/v2/auth/me" | jq -r '.loggedIn')" = true

work=$(mktemp -d)
chmod 777 "$work"
cp ../.github/zap-rules.tsv "$work/rules.tsv"

export ZAP_AUTH_HEADER=Cookie ZAP_AUTH_HEADER_VALUE="$cookie"
status=0
docker run --rm --network host -v "$work:/zap/wrk:rw" -e ZAP_AUTH_HEADER -e ZAP_AUTH_HEADER_VALUE \
  "$ZAP_IMAGE" zap-baseline.py -t "$BASE/" -c rules.tsv -I -P 18090 -m 5 \
  -r zap-web.html -J zap-web.json || status=$?

mkdir -p "$RUNNER_TEMP/zap-web"
cp "$work"/zap-web.html "$work"/zap-web.json "$RUNNER_TEMP/zap-web/" 2>/dev/null || true
# The session still holds after the scan: otherwise the second half ran signed out.
test "$(curl -fsS -H "cookie: $cookie" "$BASE/api/v2/auth/me" | jq -r '.loggedIn')" = true || {
  echo "::warning title=ZAP-Web::the session ended during the scan; the report covers less"
}
# 0: clean or warnings only (-I); 1: a FAIL rule in zap-rules.tsv hit; anything else: ZAP broke.
exit "$status"
