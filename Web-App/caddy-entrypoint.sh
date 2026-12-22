#!/bin/sh
# Caddy's start (compose.yaml mounts this file): checks BRICK_HOST and UPSTREAM_PROXY, chooses the
# certificate issuer and copies only root.crt into the volume ca-root, which the app sees read-only.
# Without BRICK_TLS_ISSUER the Caddyfile is invalid, so a start bypassing this script does not fall
# back silently to Caddy's unrestricted CA. A file of its own so that shellcheck sees it.
if [ -z "${BRICK_HOST:-}" ]; then
  echo "[caddy] ERROR: set BRICK_HOST in .env (name or IP of the server) - see UPGRADE.md" >&2
  exit 1
fi
case "${UPSTREAM_PROXY:-}" in
  none | keiner) export UPSTREAM_PROXY= ;;
  "" | *[!0-9A-Fa-f.:/\ ]*)
    echo "[caddy] ERROR: set UPSTREAM_PROXY in .env: none (Caddy reached directly) or the address(es) of the proxy in front." >&2
    echo "[caddy]   Without it all clients behind Nginx Proxy Manager or the like share one address (README.md, section 'Proxy in front of Caddy')." >&2
    exit 1 ;;
esac
# A wide network would believe every device in it its address, and the per-address throttles would run empty. The same
# limit as TRUST_PROXY (src/infra/proxyTrust.ts): more than 8 addresses only with PROXY_NETWORK_CONFIRMED=1.
for a in ${UPSTREAM_PROXY}; do
  p=${a##*/}; narrow=29; wide=16
  case "$a" in *:*) narrow=120; wide=64 ;; esac
  min=$narrow; [ "${PROXY_NETWORK_CONFIRMED:-0}" = 1 ] && min=$wide
  if [ "$p" != "$a" ] && { case "$p" in "" | *[!0-9]*) true ;; *) [ "$p" -lt "$min" ] ;; esac; }; then
    echo "[caddy] ERROR: UPSTREAM_PROXY $a is too wide (more than 8 addresses only with PROXY_NETWORK_CONFIRMED=1, at most /$wide); best only the address of the proxy in front (e.g. 172.18.0.5)." >&2
    exit 1
  fi
done
q=
# setup-ca.sh from before the English file names wrote zwischen.*; such a CA keeps working.
key=/ca-own/intermediate.key chain=/ca-own/intermediate-chain.crt
if [ ! -s "$key" ] && [ -s /ca-own/zwischen.key ]; then
  key=/ca-own/zwischen.key chain=/ca-own/zwischen-kette.crt
  echo "[caddy] WARNING: caddy/ca/zwischen.key is the name from before the English files; it works until 2028-01-01 (UPGRADE.md#ausweichnamen). Rename zwischen.key, zwischen-kette.crt to intermediate.key, intermediate-chain.crt" >&2
fi
if [ -s "$key" ]; then
  q=/ca-own/root.crt
  export BRICK_TLS_ISSUER=internal BRICK_TLS_OPTIONS='ca local'
  BRICK_OWN_CA="$(printf 'root {\ncert /ca-own/root.crt\n}\nintermediate {\ncert %s\nkey %s\n}' "$chain" "$key")"
  export BRICK_OWN_CA
elif [ "${BRICK_TLS:-}" = acme ]; then
  case "${ACME_EMAIL:-}" in
    *[!A-Za-z0-9@._+-]*) echo "[caddy] ERROR: ACME_EMAIL contains characters that are not allowed." >&2; exit 1 ;;
  esac
  export BRICK_TLS_ISSUER=acme BRICK_TLS_OPTIONS="${ACME_EMAIL:+email $ACME_EMAIL}"
  # Otherwise a root from before would still be served by the app as /ca.crt.
  rm -f /ca-root/root.crt
elif [ "${CA_WITHOUT_NAME_CONSTRAINTS:-}" = yes ] || [ "${CA_WITHOUT_NAME_CONSTRAINTS:-}" = ja ]; then
  q=/data/caddy/pki/authorities/local/root.crt
  export BRICK_TLS_ISSUER=internal BRICK_TLS_OPTIONS=sign_with_root
  echo "[caddy] WARNING: Caddy's own CA without name constraints (CA_WITHOUT_NAME_CONSTRAINTS=yes)." >&2
  echo "[caddy]   Every device with this root trusts it for ANY address. Better: sudo sh scripts/ops/setup-ca.sh" >&2
else
  echo "[caddy] ERROR: no own CA restricted to BRICK_HOST in CADDY_DIR/ca (./caddy/ca)." >&2
  echo "[caddy]   Set it up: sudo sh scripts/ops/setup-ca.sh (UPGRADE.md#ca-einrichten)." >&2
  echo "[caddy]   A public name with Let's Encrypt: BRICK_TLS=acme in .env." >&2
  echo "[caddy]   Caddy's unrestricted CA only explicitly: CA_WITHOUT_NAME_CONSTRAINTS=yes in .env." >&2
  exit 1
fi
if [ -n "$q" ]; then
  reported=
  while :; do
    if [ -f "$q" ] && ! cmp -s "$q" /ca-root/root.crt; then
      cp "$q" /ca-root/root.crt.new && chmod 644 /ca-root/root.crt.new && mv /ca-root/root.crt.new /ca-root/root.crt
    fi
    if [ -f "$q" ] && [ "$reported" != "$(cksum < "$q")" ]; then
      reported=$(cksum < "$q")
      fp=$(sed -n '/-BEGIN/,/-END/p' "$q" | sed '1d;$d' | base64 -d | sha256sum | cut -c1-64 | tr a-f A-F | sed 's/../&:/g;s/:$//')
      echo "[caddy] root for /ca.crt, SHA-256 fingerprint to compare on the device: $fp"
    fi
    sleep 5
  done &
fi
exec caddy run --config /etc/caddy/Caddyfile --adapter caddyfile
