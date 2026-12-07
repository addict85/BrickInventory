#!/bin/bash
# Caddy from the same build as in operation (Web-App/Dockerfile.caddy); the static binary runs on
# the runner too. Sets CADDY_BIN for the following steps. Run from the repository root.
set -euo pipefail
# xcaddy loads its Go modules from proxy.golang.org; with four shards building at once a download
# sometimes fails. Up to three attempts; a lasting error stays red and shows the build's own log.
log="$RUNNER_TEMP/caddy-build.log"
for attempt in 1 2 3; do
  docker build --progress=plain -f Web-App/Dockerfile.caddy -t brickinventory-caddy:ci Web-App >"$log" 2>&1 && break
  echo "::warning::Caddy build attempt $attempt failed"
  if [ "$attempt" = 3 ]; then tail -n 40 "$log"; exit 1; fi
  sleep 15
done
id=$(docker create brickinventory-caddy:ci)
docker cp "$id:/usr/bin/caddy" "$RUNNER_TEMP/caddy"
docker rm "$id" >/dev/null
"$RUNNER_TEMP/caddy" version
echo "CADDY_BIN=$RUNNER_TEMP/caddy" >> "$GITHUB_ENV"
