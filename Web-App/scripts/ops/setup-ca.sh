#!/bin/sh
# An own root CA for Caddy that only applies to BRICK_HOST (name constraints): the root
# goes onto every device, and without the constraint its key could issue certificates
# for any address those devices would then trust. Caddy only gets the intermediate with
# its key; the root key is not kept (or, on request, placed outside the server).
# UPGRADE.md#ca-einrichten.
#
#   sh scripts/ops/setup-ca.sh [BRICK_HOST]
#
#   BRICK_HOST         name or IP address; without it from the environment or .env
#   CA_DIR             target, default CADDY_DIR/ca from .env, else ./caddy/ca
#                      (compose.yaml mounts it into Caddy); CA_ORDNER still counts
#   ROOT_KEY_TARGET    path where the root key should stay (USB stick, password safe);
#                      empty = discard; WURZEL_SCHLUESSEL still counts
#   RENEW=1            replace an existing CA (every device then needs the new root,
#                      the app a new QR code)
set -eu

. "$(dirname "$0")/env-setting.sh"
HOST="${1:-$(setting BRICK_HOST "" "" | tr -d ' ')}"
[ -n "$HOST" ] || { echo "[ca] BRICK_HOST is missing (argument, environment or .env)." >&2; exit 1; }
EXPLICIT="${CA_DIR:-${CA_ORDNER:-}}"
FOLDER="${EXPLICIT:-$(setting CADDY_DIR "" ./caddy)/ca}"
ROOT_KEY_TARGET="${ROOT_KEY_TARGET:-${WURZEL_SCHLUESSEL:-}}"
RENEW="${RENEW:-${NEU:-0}}"
DAYS_ROOT=3650
DAYS_INTERMEDIATE=3649
command -v openssl >/dev/null || { echo "[ca] openssl is missing." >&2; exit 1; }
# ./caddy/ca belongs to root or Caddy's id (caddy-permissions in compose.yaml hands the key
# over on every `up`); only root can write there.
if [ -z "$EXPLICIT" ] && [ "$(id -u)" != "0" ]; then
  echo "[ca] Run with sudo: $FOLDER belongs to root or Caddy, not to this user." >&2
  exit 1
fi

if [ -e "$FOLDER/root.crt" ] && [ "$RENEW" != "1" ]; then
  echo "[ca] $FOLDER/root.crt already exists; replace it only with RENEW=1." >&2
  exit 1
fi

# Only the one address: a name permits itself and its subdomains and excludes IP
# addresses entirely; an IP address permits only itself, names only under .invalid
# (a name that never exists).
case "$HOST" in
  *:*)       SCOPE="permitted;IP:$HOST/FFFF:FFFF:FFFF:FFFF:FFFF:FFFF:FFFF:FFFF,permitted;DNS:invalid" ;;
  *[!0-9.]*) SCOPE="permitted;DNS:$HOST,excluded;IP:0.0.0.0/0.0.0.0,excluded;IP:::/::" ;;
  *)         SCOPE="permitted;IP:$HOST/255.255.255.255,permitted;DNS:invalid" ;;
esac

umask 077
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT INT TERM

cat > "$WORK/ext.cnf" <<EOF
[root]
basicConstraints = critical, CA:TRUE, pathlen:1
keyUsage = critical, keyCertSign, cRLSign
subjectKeyIdentifier = hash
nameConstraints = critical, $SCOPE

[intermediate]
basicConstraints = critical, CA:TRUE, pathlen:0
keyUsage = critical, digitalSignature, keyCertSign, cRLSign
extendedKeyUsage = serverAuth
subjectKeyIdentifier = hash
authorityKeyIdentifier = keyid:always
nameConstraints = critical, $SCOPE
EOF

# The file names (intermediate.*) are what Caddy's start script (caddy-entrypoint.sh) reads.
openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out "$WORK/root.key" 2>/dev/null
openssl req -new -key "$WORK/root.key" -subj "/CN=BrickInventory Wurzel ($HOST)" -out "$WORK/root.csr"
openssl x509 -req -in "$WORK/root.csr" -signkey "$WORK/root.key" -sha256 -days "$DAYS_ROOT" \
  -extfile "$WORK/ext.cnf" -extensions root -out "$WORK/root.crt" 2>/dev/null
openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out "$WORK/intermediate.key" 2>/dev/null
openssl req -new -key "$WORK/intermediate.key" -subj "/CN=BrickInventory Zwischenstelle ($HOST)" \
  -out "$WORK/intermediate.csr"
openssl x509 -req -in "$WORK/intermediate.csr" -CA "$WORK/root.crt" -CAkey "$WORK/root.key" \
  -CAcreateserial -sha256 -days "$DAYS_INTERMEDIATE" -extfile "$WORK/ext.cnf" -extensions intermediate \
  -out "$WORK/intermediate.crt" 2>/dev/null
openssl verify -CAfile "$WORK/root.crt" "$WORK/intermediate.crt" >/dev/null

mkdir -p "$FOLDER"
# The chain with the root: Caddy serves it, and the app pins the root.
cat "$WORK/intermediate.crt" "$WORK/root.crt" > "$WORK/intermediate-chain.crt"
for f in root.crt intermediate.crt intermediate-chain.crt intermediate.key; do
  cp "$WORK/$f" "$FOLDER/$f.new"
done
chmod 644 "$FOLDER/root.crt.new" "$FOLDER/intermediate.crt.new" "$FOLDER/intermediate-chain.crt.new"
chmod 600 "$FOLDER/intermediate.key.new"
for f in root.crt intermediate.crt intermediate-chain.crt intermediate.key; do
  mv "$FOLDER/$f.new" "$FOLDER/$f"
done
# The old names as hard links to the same files: an operator's own compose file from before
# the English names still reads zwischen.*, and a stale intermediate key cannot stay behind.
for f in crt kette.crt key; do
  new=intermediate.$f; [ "$f" != kette.crt ] || new=intermediate-chain.crt
  old=zwischen.$f; [ "$f" != kette.crt ] || old=zwischen-kette.crt
  ln -f "$FOLDER/$new" "$FOLDER/$old.new"
  mv "$FOLDER/$old.new" "$FOLDER/$old"
done

if [ -n "$ROOT_KEY_TARGET" ]; then
  cp "$WORK/root.key" "$ROOT_KEY_TARGET"
  chmod 600 "$ROOT_KEY_TARGET"
  echo "[ca] root key at $ROOT_KEY_TARGET; take it off the server."
else
  echo "[ca] root key discarded. A new intermediate (in $DAYS_INTERMEDIATE days) then means: a new CA."
fi
FP=$(openssl x509 -in "$FOLDER/root.crt" -pubkey -noout | openssl pkey -pubin -outform der | openssl dgst -sha256 -binary | base64)
echo "[ca] root for $HOST in $FOLDER/root.crt, fingerprint (fp) $FP"
# A device shows this value when installing; it is in Caddy's log as well.
echo "[ca] SHA-256 of the certificate to compare on every device: $(openssl x509 -in "$FOLDER/root.crt" -noout -fingerprint -sha256 | sed 's/^[^=]*=//')"
echo "[ca] Next: docker compose up -d caddy, then the root onto the devices and link the app again."
