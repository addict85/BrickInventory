#!/bin/sh
# A throwaway CA for the profile server (profile-server.sh): the release build speaks only https and trusts a
# private root only after its fingerprint is confirmed, so the run needs a root of its own. It is name-constrained
# to the one address, as a root anyone installs on a device should be, and lives only on the runner.
#   CA_DIR=… sh test-ca.sh <IPv4 address>
set -eu
HOST="$1"
SCOPE="permitted;IP:$HOST/255.255.255.255,permitted;DNS:invalid"
umask 077
mkdir -p "$CA_DIR"
cd "$CA_DIR"
cat > ext.cnf <<EOF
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
for name in root intermediate; do
  openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out "$name.key" 2>/dev/null
  openssl req -new -key "$name.key" -subj "/CN=BrickInventory test $name ($HOST)" -out "$name.csr"
done
openssl x509 -req -in root.csr -signkey root.key -sha256 -days 30 -extfile ext.cnf -extensions root \
  -out root.crt 2>/dev/null
openssl x509 -req -in intermediate.csr -CA root.crt -CAkey root.key -CAcreateserial -sha256 -days 29 \
  -extfile ext.cnf -extensions intermediate -out intermediate.crt 2>/dev/null
openssl verify -CAfile root.crt intermediate.crt >/dev/null
# The chain with the root: the server sends it, and the app pins the root.
cat intermediate.crt root.crt > intermediate-chain.crt
