#!/bin/bash
# Caddy as a test tool: an HTTPS server with HTTP/2 in front of the app where a run needs one (Lighthouse's phone
# profile, the emulator of the Android benchmarks). Operation brings its own reverse proxy, so nothing of this is
# shipped. The static binary from the official image, pinned by digest, runs on the runner too. Sets CADDY_BIN for
# the following steps. Dependabot does not read shell scripts: renew the digest by hand, nothing of it ships.
set -euo pipefail
image=caddy:2.11.9-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0
id=$(docker create "$image")
docker cp "$id:/usr/bin/caddy" "$RUNNER_TEMP/caddy"
docker rm "$id" >/dev/null
"$RUNNER_TEMP/caddy" version
echo "CADDY_BIN=$RUNNER_TEMP/caddy" >> "$GITHUB_ENV"
