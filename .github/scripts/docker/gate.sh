#!/bin/bash
# Decides whether an image is built: by hand only on main with a green CI run for HEAD, from
# workflow_run only after green CI and a change under Web-App/ (workflow_run knows no paths
# filter; the first parent also covers a merge commit). No pipe into grep -q: it quits early, the
# writer dies of SIGPIPE, and pipefail reads that as "no change" on a big merge. TAG_INPUT only via
# env, never substituted: a second line would otherwise stand as a further entry in tags/build-args.
set -euo pipefail
if [ -n "$TAG_INPUT" ] && ! [[ "$TAG_INPUT" =~ ^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$ ]]; then
  echo "::error::Invalid tag (allowed: letters, digits, _ . -, at most 128 characters, one line)."
  exit 1
fi
SHA=$(git rev-parse HEAD)
{ echo "tag=$TAG_INPUT"; echo "sha=$SHA"; echo "short=$(git rev-parse --short=7 HEAD)"; } >> "$GITHUB_OUTPUT"
if [ "$EVENT" = "workflow_dispatch" ]; then
  if [ "$REF" != "refs/heads/main" ]; then
    echo "::error::Start by hand only on main ($REF) — only what CI checked there is signed."
    exit 1
  fi
  green=$(gh api "repos/$REPO/actions/workflows/web-ci.yml/runs?head_sha=$SHA&status=success&per_page=1" --jq '.total_count') || green=0
  if ! [ "${green:-0}" -ge 1 ] 2>/dev/null; then
    echo "::error::No green CI run on $SHA — no image."
    exit 1
  fi
  echo "build=true" >> "$GITHUB_OUTPUT"
elif [ "$RESULT" != "success" ]; then
  echo "CI on this commit: $RESULT — no image."
  echo "build=false" >> "$GITHUB_OUTPUT"
elif grep -qE '^(Web-App/|\.github/workflows/docker-publish\.yml|\.github/scripts/docker/)' <<<"$(git diff --name-only HEAD^1 HEAD)"; then
  echo "build=true" >> "$GITHUB_OUTPUT"
else
  echo "No change to Web-App/ — no image."
  echo "build=false" >> "$GITHUB_OUTPUT"
fi
