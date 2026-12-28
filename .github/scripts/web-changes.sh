#!/bin/bash
# Writes web=true|false: whether a pull request (BASE_SHA...HEAD_SHA) touches what the web suite
# checks. “test” is required on main and a skipped required job counts as passed; without a pull
# request (push, dispatch) the suite always runs.
set -euo pipefail
# The same globs as web-ci.yml's push filter, in the same order; release-guard.js checks that they agree.
PATHS=(
  'Web-App/**'
  'shared/**'
  'Android-App/core-contract/src/main/java/**'
  'Android-App/core-data-remote/src/main/java/ch/brickinventoryapp/dataremote/api/**'
  'Android-App/tools/contract/app-api.json'
  'Android-App/tools/release-certificate.sha256'
  'Android-App/core-model/src/main/java/ch/brickinventoryapp/model/api/**'
  '.github/**'
  'docs/**'
  'README.md'
)
if [ -z "${BASE_SHA:-}" ]; then
  echo "web=true" >> "$GITHUB_OUTPUT"
  exit 0
fi
web=false
while IFS= read -r file; do
  for glob in "${PATHS[@]}"; do
    # In [[ ]] a * also matches slashes, so 'dir/**' covers every depth, as in the workflow filter.
    # shellcheck disable=SC2053
    [[ $file == $glob ]] && web=true
  done
done < <(git diff --name-only "$BASE_SHA...$HEAD_SHA")
echo "web=$web" >> "$GITHUB_OUTPUT"
if [ "$web" = false ]; then
  echo "::notice title=Web-CI::No web files changed, the suite does not run."
fi
