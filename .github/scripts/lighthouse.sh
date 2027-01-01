#!/bin/bash
# Lighthouse CI against the demo (Web-App/scripts/ops/demo.js, run in Web-App after `npm run build`), the
# phone profile behind an HTTPS proxy:
# the demo account's session cookie goes on every request Lighthouse sends, so every main view is measured
# signed in. Budgets and pages: Web-App/lighthouserc.json and lighthouserc.mobile.json. LHCI_VERSION and
# CHROME_PATH come from the workflow. Reports land in $RUNNER_TEMP/lighthouse.
# Each page URL carries its own ?page=: LHCI groups runs by URL without the hash, so three hash routes
# were one result and a regression never named its page. The app ignores the parameter.
set -euo pipefail
: "${LHCI_VERSION:?LHCI_VERSION missing}"
BASE=http://localhost:3000
out="$RUNNER_TEMP/lighthouse"
scripts=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
mkdir -p "$out"

nohup node scripts/ops/demo.js --port=3000 > "$out/demo.log" 2>&1 &
for i in $(seq 1 90); do
  if curl -fsS "$BASE/api/v2/health" > /dev/null; then echo "Demo ready after ${i}x2 s"; break; fi
  if [ "$i" = 90 ]; then echo "::error title=Demo does not start::$(tail -c 1500 "$out/demo.log" | tr '\n' ' ')"; exit 1; fi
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

# Two profiles: desktop (lighthouserc.json) and a phone with simulated slow 4G and a slower CPU, four times
# slower than the usual runner (lighthouserc.mobile.json). The cookie is added to the checked-in
# configuration here, never written into the repository.
lhci() { npx --yes "@lhci/cli@$LHCI_VERSION" "$@"; }

# The phone measures through a proxy over HTTP/2, as the app runs in operation (Web-App/README.md): the bare
# port speaks HTTP/1.1 only, where Lighthouse simulates six connections per host and every small file
# waits its round trip, a cost the operated app does not have. CADDY_BIN comes from caddy-bin.sh.
: "${CADDY_BIN:?CADDY_BIN missing}"
cat > "$out/Caddyfile" <<'CADDY'
{
	admin off
	auto_https disable_redirects
	skip_install_trust
}
https://localhost:3443 {
	tls internal
	reverse_proxy localhost:3000 {
		header_up Host localhost:3000
	}
}
CADDY
XDG_DATA_HOME="$out/caddy-data" XDG_CONFIG_HOME="$out/caddy-config" \
  nohup "$CADDY_BIN" run --config "$out/Caddyfile" --adapter caddyfile > "$out/caddy.log" 2>&1 &
for i in $(seq 1 30); do
  if curl -fsSk --http2 "https://localhost:3443/api/v2/health" > /dev/null; then break; fi
  if [ "$i" = 30 ]; then echo "::error title=Caddy does not start::$(tail -c 1500 "$out/caddy.log" | tr '\n' ' ')"; exit 1; fi
  sleep 1
done

# lighthouse-collect.js measures every page five times (numberOfRuns), fifteen times where the blocking time
# lies near its budget, and prints the medians. A run Lighthouse
# aborts without a value (NO_NAVSTART, a trace it could not record) is repeated there instead of ending the
# job. For the phone it also measures the runner's speed around every run and judges the run with the CPU
# multiplier that belongs to it, so the phone is as fast on every runner; a runner it cannot judge ends the
# job red and says so.
# Every metric is asserted on its own median over all runs of the page ("median" in the configurations): the single
# median run let one slow run decide its TBT.
failed=0
for profile in lighthouserc.json lighthouserc.mobile.json; do
  name=${profile%.json}
  config="$out/$profile"
  jq --arg cookie "$cookie" '.ci.collect.settings.extraHeaders = ({Cookie: $cookie} | tojson)' "$profile" > "$config"
  node "$scripts/lighthouse-collect.js" "$config"
  # Both profiles report before the job fails, so one run names every page over its budget.
  lhci assert --config="$config" || { echo "::error title=Lighthouse ($name)::over budget"; failed=1; }
  lhci upload --config="$config" --outputDir="$out/reports/$name"
done
exit "$failed"
