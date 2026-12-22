#!/bin/bash
# A pushed tag vX.Y.Z starts docker-publish.yml on main with `release`: only a run on main reaches the
# environment docker-hub, and the tag only names what to release (release-gate.sh checks it there).
# workflow_dispatch is the one event GITHUB_TOKEN may start.
set -euo pipefail
if ! [[ "$TAG" =~ ^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]]; then
  echo "::error::$TAG is not a release tag vX.Y.Z — nothing started."
  exit 1
fi
gh workflow run docker-publish.yml --repo "$REPO" --ref main -f release="$TAG"
echo "::notice::docker-publish.yml on main releases $TAG; see Actions → Web-App."
