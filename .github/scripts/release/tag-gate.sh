#!/bin/bash
# Which tag, which commit, which green build run: a branch named android-v… does not count, the
# tag must exist and point to exactly the built commit, and that commit must lie on main.
# INPUT (manual) or FROM_RUN/RUN_COMMIT/RUN_ID (workflow_run); writes tag, commit, run.
set -euo pipefail
NAME="${INPUT:-$FROM_RUN}"
if ! printf '%s' "$NAME" | grep -Eq '^android-v[0-9A-Za-z._-]{1,64}$'; then
  echo "::error::“$NAME” is not a tag android-v…. Nothing is signed."
  exit 1
fi
if ! REF=$(gh api "repos/$GITHUB_REPOSITORY/git/ref/tags/$NAME" --jq '"\(.object.type) \(.object.sha)"'); then
  echo "::error::There is no tag $NAME (a branch of that name does not count). Nothing is signed."
  exit 1
fi
KIND=${REF% *}; COMMIT=${REF#* }
# An annotated tag first points to its tag object.
if [ "$KIND" = tag ]; then COMMIT=$(gh api "repos/$GITHUB_REPOSITORY/git/tags/$COMMIT" --jq .object.sha); fi
if [ -n "$RUN_ID" ]; then
  RUN="$RUN_ID"
  if [ "$COMMIT" != "$RUN_COMMIT" ]; then
    echo "::error::$NAME points to $COMMIT, $RUN_COMMIT was built. Nothing is signed."
    exit 1
  fi
else
  RUN=$(gh api "repos/$GITHUB_REPOSITORY/actions/workflows/android.yml/runs?event=push&branch=$NAME&head_sha=$COMMIT&status=success&per_page=20" \
    --jq '.workflow_runs | sort_by(.created_at) | last | .id // empty')
fi
if ! printf '%s' "$COMMIT" | grep -Eq '^[0-9a-f]{40}$' || ! printf '%s' "$RUN" | grep -Eq '^[0-9]+$'; then
  echo "::error::There is no green build run for $NAME. Nothing is signed."
  exit 1
fi
# Anyone with write access can tag any commit; only what lies on main went through review and CI.
STATE=$(gh api "repos/$GITHUB_REPOSITORY/compare/main...$COMMIT" --jq .status)
case "$STATE" in
  identical|behind) echo "$NAME ($COMMIT) lies on main." ;;
  *) echo "::error::$NAME points to $COMMIT, which does not lie on main ($STATE). Nothing is signed."; exit 1 ;;
esac
{ echo "tag=$NAME"; echo "commit=$COMMIT"; echo "run=$RUN"; } >> "$GITHUB_OUTPUT"
echo "$NAME → $COMMIT, build run $RUN"
