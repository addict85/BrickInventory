#!/bin/bash
# Starts the test server for the Baseline Profile run (run in Web-App). The emulator reaches the
# runner's loopback as PROFILE_HOST; the release build speaks only https, so Caddy serves the server
# with an own CA for that address and the generator confirms the root's fingerprint as a user
# would. Account, password and keys are new in every run and never leave the runner.
set -euo pipefail
user="profile-$(openssl rand -hex 6)"
password=$(openssl rand -hex 24)
echo "::add-mask::$password"
server="https://$PROFILE_HOST:8443"
DATA_KEY=$(openssl rand -base64 32)
export DATA_KEY
PROFILE_USER="$user" PROFILE_PASSWORD="$password" node scripts/ops/profile-account.js
CA_DIR="$RUNNER_TEMP/ca" sh ../.github/scripts/android/test-ca.sh "$PROFILE_HOST"
fingerprint=$(openssl x509 -in "$RUNNER_TEMP/ca/root.crt" -pubkey -noout \
  | openssl pkey -pubin -outform der | openssl dgst -sha256 -r | cut -d' ' -f1)
# One process for the run; outside development the start refuses ROLE=both without this confirmation.
# The profile account has no factor and the benchmark cannot type a code: admins only, confirmed, since
# operation refuses a switched-off protection otherwise. The emulator cannot attest a key, so its access would end
# after ten minutes, in the middle of the run; hence no signed requests here, confirmed the same way.
SESSION_SECRET=$(openssl rand -hex 32) PORT=3000 APP_BASE_URL="$server" DB_ALLOW_SUPERUSER=1 ROLE_COMBINED_CONFIRMED=1 \
  REQUIRE_SECOND_FACTOR=admins REQUEST_PROOF_REQUIRED_FROM=off \
  PROTECTION_OFF_CONFIRMED=REQUIRE_SECOND_FACTOR,REQUEST_PROOF_REQUIRED_FROM \
  nohup node dist/server.js > "$RUNNER_TEMP/server.log" 2>&1 &
cat > "$RUNNER_TEMP/Caddyfile" <<EOF
{
  admin off
  auto_https disable_redirects
  skip_install_trust
  default_sni $PROFILE_HOST
  pki {
    ca local {
      root {
        cert $RUNNER_TEMP/ca/root.crt
      }
      intermediate {
        cert $RUNNER_TEMP/ca/intermediate-chain.crt
        key $RUNNER_TEMP/ca/intermediate.key
      }
    }
  }
}
$server {
  tls {
    issuer internal {
      ca local
    }
  }
  reverse_proxy 127.0.0.1:3000
}
EOF
XDG_DATA_HOME="$RUNNER_TEMP/caddy-state" XDG_CONFIG_HOME="$RUNNER_TEMP/caddy-state" "$CADDY_BIN" start --config "$RUNNER_TEMP/Caddyfile" --adapter caddyfile
# One real sign-in through the CA: a broken seed fails here in seconds, not after the emulator.
api() { curl -fsS --connect-to "$PROFILE_HOST:8443:127.0.0.1:8443" --cacert "$RUNNER_TEMP/ca/root.crt" "$@"; }
api --retry 30 --retry-all-errors --retry-delay 2 "$server/api/v2/health/live" >/dev/null
token=$(api -H 'content-type: application/json' \
  -d "{\"username\":\"$user\",\"password\":\"$password\"}" "$server/api/v2/auth/login" | jq -er .token)
sets=$(api -H "Authorization: Bearer $token" "$server/api/v2/sets" | jq -e '.sets | length')
# Fewer than seeded would let the gallery benchmark scroll a handful of tiles.
if [ "$sets" -lt "${PROFILE_SETS:-1}" ]; then echo "::error::the profile account sees $sets of ${PROFILE_SETS:-1} sets"; exit 1; fi
# The benchmark's large stock: a seed that silently failed would let it measure a short list.
if [ "${PROFILE_PARTS:-0}" -gt 0 ]; then
  started=$(date +%s%3N)
  parts=$(api -H "Authorization: Bearer $token" "$server/api/v2/parts/manual" | jq -e '.parts | length')
  # The app gives up on an answer after 60 s and retries, so its list then stays on "Loading…".
  echo "manual parts list: $parts rows in $(($(date +%s%3N) - started)) ms"
  if [ "$parts" -lt "$PROFILE_PARTS" ]; then echo "::error::the profile account sees $parts of $PROFILE_PARTS parts"; exit 1; fi
fi
{ echo "PROFILE_SERVER=$server"; echo "PROFILE_USER=$user"; echo "PROFILE_PASSWORD=$password"
  echo "PROFILE_FINGERPRINT=$fingerprint"; } >> "$GITHUB_ENV"
