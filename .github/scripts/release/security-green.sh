#!/bin/bash
# The vulnerability check of the runtime dependencies (security.yml, job android-dependencies)
# must be green for exactly COMMIT.
set -euo pipefail
RUN=$(gh api "repos/$GITHUB_REPOSITORY/actions/workflows/security.yml/runs?head_sha=$COMMIT&status=completed&per_page=20" \
  --jq '.workflow_runs | sort_by(.created_at) | last | .id // empty')
if [ -z "$RUN" ]; then
  echo "::error::There is no finished security run for $COMMIT yet. Wait, then restart this run."
  exit 1
fi
RESULT=$(gh api "repos/$GITHUB_REPOSITORY/actions/runs/$RUN/jobs?per_page=100" \
  --jq '[.jobs[] | select(.name | startswith("Trivy (Android-Abhängigkeiten")) | .conclusion] | first // "missing"')
if [ "$RESULT" != success ]; then
  echo "::error::The vulnerability check of the Android dependencies was not green for $COMMIT ($RESULT, run $RUN). Nothing is signed."
  exit 1
fi
echo "Android dependencies without known vulnerability (security run $RUN)."
