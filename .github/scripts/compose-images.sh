#!/bin/bash
# The foreign images of Web-App/compose.yaml as a JSON list (output images) for the Trivy matrix, as written
# there: a tag is scanned the way an operator's next `docker compose pull` gets it, so a fixable hole shows up
# without a change in this repository. Our own image comes from a variable and is scanned where it is built.
# Run from the repository root.
set -euo pipefail
images=$(sed -n 's/^[[:space:]]*image:[[:space:]]*\([^[:space:]#$]\{1,\}\)[[:space:]]*\(#.*\)\{0,1\}$/\1/p' Web-App/compose.yaml | sort -u)
[ -n "$images" ] || { echo "::error title=compose.yaml::No foreign image found."; exit 1; }
echo "images=$(jq -R . <<<"$images" | jq -sc .)" >> "$GITHUB_OUTPUT"
