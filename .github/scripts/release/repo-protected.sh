#!/bin/bash
# “Lies on main” only means “went through review and CI” if main enforces it, and “only an admin
# sets a tag, none is moved” only holds with an active tag ruleset matching TAG (docs/ANDROID-RELEASE.md).
set -euo pipefail
if ! KINDS=$(gh api "repos/$GITHUB_REPOSITORY/rules/branches/main" --jq '[.[].type] | unique | join(",")'); then
  echo "::error::The rules of main could not be read. Nothing is signed."
  exit 1
fi
for rule in pull_request required_status_checks non_fast_forward; do
  case ",$KINDS," in
    *",$rule,"*) ;;
    *) echo "::error::main has no rule $rule (Settings → Rules → Rulesets, docs/ANDROID-RELEASE.md). Nothing is signed."; exit 1 ;;
  esac
done
echo "main: $KINDS"

if ! LIST=$(gh api "repos/$GITHUB_REPOSITORY/rulesets?targets=tag&includes_parents=true&per_page=100"); then
  echo "::error::The tag rulesets could not be read. Nothing is signed."
  exit 1
fi
KINDS=","
for ID in $(printf '%s' "$LIST" | jq -r '.[] | select(.target == "tag" and .enforcement == "active") | .id'); do
  if ! RULES=$(gh api "repos/$GITHUB_REPOSITORY/rulesets/$ID?includes_parents=true"); then
    echo "::error::The tag ruleset $ID could not be read. Nothing is signed."
    exit 1
  fi
  MATCHES=no
  while IFS= read -r PATTERN; do
    [ -n "$PATTERN" ] || continue
    # shellcheck disable=SC2053 # the pattern is a glob
    if [ "$PATTERN" = "~ALL" ] || [[ "refs/tags/$TAG" == $PATTERN ]]; then MATCHES=yes; fi
  done < <(printf '%s' "$RULES" | jq -r '.conditions.ref_name.include[]?')
  while IFS= read -r PATTERN; do
    [ -n "$PATTERN" ] || continue
    # shellcheck disable=SC2053
    if [[ "refs/tags/$TAG" == $PATTERN ]]; then MATCHES=no; fi
  done < <(printf '%s' "$RULES" | jq -r '.conditions.ref_name.exclude[]?')
  if [ "$MATCHES" = yes ]; then KINDS="$KINDS$(printf '%s' "$RULES" | jq -r '[.rules[].type] | join(",")'),"; fi
done
for rule in creation update deletion; do
  case "$KINDS" in
    *",$rule,"*) ;;
    *) echo "::error::No active tag ruleset with the rule $rule matches $TAG (Settings → Rules → Rulesets, docs/ANDROID-RELEASE.md). Nothing is signed."; exit 1 ;;
  esac
done
echo "$TAG: ${KINDS//,/ }"
