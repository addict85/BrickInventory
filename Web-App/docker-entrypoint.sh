#!/bin/sh
set -e

# The image starts as brickinv; in compose.yaml the service data-permissions prepares ./data
# beforehand. Only with `--user root` (a single `docker run` without compose) does the
# start prepare it itself and drop the privileges afterwards.
if [ "$(id -u)" = 0 ]; then
  echo "[entrypoint] Started as root: preparing the data directories …"
  # The data key lies outside /app/data; Docker creates the folder owned by root, and the
  # server has to create and read the file.
  # /app/schluessel is the mount of installations from before the English rename.
  for f in /app/keys /app/keys/data-key /app/schluessel /app/schluessel/datenschluessel; do
    [ -e "$f" ] && chown -h brickinv:brickinv "$f" 2>/dev/null || true
  done
  sh /app/data-permissions.sh
  exec su-exec brickinv "$0" "$@"
fi

if [ -d /app/data ] && [ ! -w /app/data ]; then
  echo "[entrypoint] /app/data is not writable for $(id -un 2>/dev/null || id -u). Start once with" >&2
  echo "[entrypoint]   docker run --user root … or run the service data-permissions (compose.yaml)." >&2
fi

# What the server creates (uploads can be invoices) is readable on the host by its account only.
umask 077
echo "[entrypoint] Starting the server (role ${ROLE:-beides})."
exec node dist/server.js
