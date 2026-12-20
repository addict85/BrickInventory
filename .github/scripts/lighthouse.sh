#!/bin/bash
# Lighthouse CI against the demo (Web-App/scripts/ops/demo.js, run in Web-App after `npm run build`):
# the demo account's session cookie goes on every request Lighthouse sends, so gallery, finances and a
# set detail are measured signed in. Budgets and pages: Web-App/lighthouserc.json. LHCI_VERSION and
# CHROME_PATH come from the workflow. Reports land in $RUNNER_TEMP/lighthouse.
# Each page URL carries its own ?page=: LHCI groups runs by URL without the hash, so three hash routes
# were one result and a regression never named its page. The app ignores the parameter.
set -euo pipefail
: "${LHCI_VERSION:?LHCI_VERSION missing}"
BASE=http://localhost:3000
out="$RUNNER_TEMP/lighthouse"
mkdir -p "$out"

nohup node scripts/ops/demo.js --port=3000 > "$out/demo.log" 2>&1 &
for i in $(seq 1 90); do
  if curl -fsS "$BASE/api/v2/health" > /dev/null; then echo "Demo ready after ${i}x2 s"; break; fi
  if [ "$i" = 90 ]; then echo "::error title=Demo startet nicht::$(tail -c 1500 "$out/demo.log" | tr '\n' ' ')"; exit 1; fi
  sleep 2
done

# The demo's published password (scripts/ops/demo.js); the database lives only in this run.
body=$(jq -n '{username: "demo", password: "Demo-Passwort-2026", without_token: true}')
jar=$(mktemp)
curl -fsS -c "$jar" -H 'content-type: application/json' --data "$body" "$BASE/api/v2/auth/login" > /dev/null
cookie=$(sed 's/^#HttpOnly_//' "$jar" | awk '!/^#/ && NF >= 7 { printf "%s%s=%s", sep, $6, $7; sep = "; " }')
[ -n "$cookie" ] || { echo "::error title=Lighthouse::the demo account got no session cookie"; exit 1; }
echo "::add-mask::$cookie"
# Without the session every page would only show the sign-in: budgets that measure nothing.
test "$(curl -fsS -H "cookie: $cookie" "$BASE/api/v2/auth/me" | jq -r '.loggedIn')" = true

# The cookie is added to the checked-in configuration here, never written into the repository.
config="$out/lighthouserc.json"
jq --arg cookie "$cookie" '.ci.collect.settings.extraHeaders = ({Cookie: $cookie} | tojson)' lighthouserc.json > "$config"
lhci() { npx --yes "@lhci/cli@$LHCI_VERSION" "$@"; }

# One run per call: a run Lighthouse aborts without a value (NO_NAVSTART, a trace it could not record) ended
# the whole job in autorun. Each page still needs its three measured runs; only a run without a result is
# repeated, at most three times per page, and the budgets are asserted on the median as before.
rm -rf .lighthouseci
runs=$(jq -r '.ci.collect.numberOfRuns' "$config")
for url in $(jq -r '.ci.collect.url[]' "$config"); do
  measured=0
  aborted=0
  while [ "$measured" -lt "$runs" ]; do
    if lhci collect --config="$config" --url="$url" --numberOfRuns=1 --additive; then
      measured=$((measured + 1))
    else
      aborted=$((aborted + 1))
      echo "::warning title=Lighthouse::run on $url without a result ($aborted)"
      [ "$aborted" -le 3 ] || { echo "::error title=Lighthouse::$url: more than three runs without a result"; exit 1; }
    fi
  done
done
lhci assert --config="$config"
lhci upload --config="$config" --outputDir="$out/reports"
