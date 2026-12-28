#!/bin/bash
# A bypass right in the ruleset of main would turn review and CI into a request. Only those who
# may edit rulesets see the list; GITHUB_TOKEN usually does not, so READ_TOKEN
# (secret REGELN_LESETOKEN, Administration: Read-only) reads it when set.
set -euo pipefail
export GH_TOKEN="${READ_TOKEN:-$DEFAULT_TOKEN}"
if ! MAIN=$(gh api "repos/$GITHUB_REPOSITORY/rules/branches/main" --jq '[.[].ruleset_id] | unique | .[]'); then
  echo "::error::The rules of main could not be read. Nothing is signed."
  exit 1
fi
if ! TAGS=$(gh api "repos/$GITHUB_REPOSITORY/rulesets?targets=tag&includes_parents=true&per_page=100" \
      --jq '.[] | select(.enforcement == "active") | .id'); then
  echo "::error::The tag rulesets could not be read. Nothing is signed."
  exit 1
fi
for ID in $MAIN $TAGS; do
  if ! R=$(gh api "repos/$GITHUB_REPOSITORY/rulesets/$ID?includes_parents=true"); then
    echo "::error::The ruleset $ID could not be read. Nothing is signed."
    exit 1
  fi
  NAME=$(printf '%s' "$R" | jq -r '.name')
  if ! printf '%s' "$R" | jq -e 'has("bypass_actors")' >/dev/null; then
    echo "::error title=Bypass list not readable::The token does not see the bypass list of “$NAME”. Create the secret REGELN_LESETOKEN in the environment release (docs/ANDROID-RELEASE.md, step 5). Nothing is signed."
    exit 1
  fi
  # Only the role Repository admin may create a tag (step 2); nobody for main.
  if [ "$(printf '%s' "$R" | jq -r '.target')" = tag ]; then
    FOREIGN=$(printf '%s' "$R" | jq '[.bypass_actors[] | select(.actor_type != "RepositoryRole" or .actor_id != 5)] | length')
  else
    FOREIGN=$(printf '%s' "$R" | jq '.bypass_actors | length')
  fi
  if [ "$FOREIGN" != 0 ]; then
    echo "::error title=Bypass allowed::The ruleset “$NAME” ($ID) has bypass actors: $(printf '%s' "$R" | jq -c '[.bypass_actors[] | {actor_type, actor_id, bypass_mode}]'). Remove them (docs/ANDROID-RELEASE.md). Nothing is signed."
    exit 1
  fi
  echo "Ruleset “$NAME” ($ID): no unauthorized bypass."
done
