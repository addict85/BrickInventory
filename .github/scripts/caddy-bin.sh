#!/bin/bash
# Caddy from the same build as in operation (Web-App/Dockerfile.caddy); the static binary runs on
# the runner too. Sets CADDY_BIN for the following steps. Run from the repository root.
set -euo pipefail
docker build -q -f Web-App/Dockerfile.caddy -t brickinventory-caddy:ci Web-App >/dev/null
id=$(docker create brickinventory-caddy:ci)
docker cp "$id:/usr/bin/caddy" "$RUNNER_TEMP/caddy"
docker rm "$id" >/dev/null
"$RUNNER_TEMP/caddy" version
echo "CADDY_BIN=$RUNNER_TEMP/caddy" >> "$GITHUB_ENV"
