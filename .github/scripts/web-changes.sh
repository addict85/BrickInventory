#!/bin/bash
# Writes web=true|false: whether a pull request (BASE_SHA...HEAD_SHA) touches what the web suite
# checks. “test” is required on main and a skipped required job counts as passed; without a pull
# request (push, dispatch) the suite always runs. The same paths as web-ci.yml's push filter.
set -euo pipefail
if [ -z "${BASE_SHA:-}" ]; then
  echo "web=true" >> "$GITHUB_OUTPUT"
  exit 0
fi
PATTERN='^(Web-App/|shared/|\.github/|docs/|README\.md$|Android-App/core-contract/src/main/java/)'
if git diff --name-only "$BASE_SHA...$HEAD_SHA" | grep -Eq "$PATTERN"; then
  echo "web=true" >> "$GITHUB_OUTPUT"
else
  echo "web=false" >> "$GITHUB_OUTPUT"
  echo "::notice title=Web-CI::No web files changed, the suite does not run."
fi
