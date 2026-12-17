#!/bin/bash
# The environment's rules ENVIRONMENT are not in the repository; without them a run on any
# branch would be enough to reach its keys. Needs GH_TOKEN with actions: read.
set -euo pipefail
if ! U=$(gh api "repos/$GITHUB_REPOSITORY/environments/$ENVIRONMENT"); then
  echo "::error::The protection rules of the environment $ENVIRONMENT could not be read (actions: read). Nothing is signed."
  exit 1
fi
REVIEWERS=$(printf '%s' "$U" | jq '[.protection_rules[]? | select(.type == "required_reviewers") | .reviewers[]?] | length')
CUSTOM=$(printf '%s' "$U" | jq -r '.deployment_branch_policy.custom_branch_policies // false')
BYPASS=$(printf '%s' "$U" | jq -r '.can_admins_bypass')
SELF_REVIEW=$(printf '%s' "$U" | jq -r '[.protection_rules[]? | select(.type == "required_reviewers") | .prevent_self_review] | any')
WAIT=$(printf '%s' "$U" | jq '[.protection_rules[]? | select(.type == "wait_timer") | .wait_timer // 0] | max // 0')
if [ "$REVIEWERS" -lt 1 ]; then
  echo "::error::The environment $ENVIRONMENT has no required reviewer (Settings → Environments → $ENVIRONMENT → Required reviewers). Nothing is signed."
  exit 1
fi
# Otherwise an administrator would approve past the required reviewers.
if [ "$BYPASS" != false ]; then
  echo "::error::The environment $ENVIRONMENT lets administrators bypass the rules (Allow administrators to bypass: off). Nothing is signed."
  exit 1
fi
# Only a warning: the owner publishes alone; approval stays mandatory, four eyes are not enforced.
# A wait timer gives the owner time to notice and reject a run from a taken-over account.
if [ "$SELF_REVIEW" != true ] && [ "$WAIT" -lt 30 ]; then
  echo "::warning title=Selbstfreigabe::The environment $ENVIRONMENT allows approving one's own runs without a wait timer (no four-eyes principle): add a second reviewer with Prevent self-review or a Wait timer of at least 30 minutes (docs/ANDROID-RELEASE.md, step 1)."
fi
if [ "$CUSTOM" != true ]; then
  echo "::error::The environment $ENVIRONMENT allows every branch (Deployment branches and tags: Selected, only the branch main). Nothing is signed."
  exit 1
fi
POLICIES=$(gh api "repos/$GITHUB_REPOSITORY/environments/$ENVIRONMENT/deployment-branch-policies" \
  --jq '[.branch_policies[] | "\(.type // "branch"):\(.name)"] | sort | join(",")')
if [ "$POLICIES" != "branch:main" ]; then
  echo "::error::The environment $ENVIRONMENT allows “$POLICIES” instead of only the branch main (docs/ANDROID-RELEASE.md). Nothing is signed."
  exit 1
fi
echo "Environment $ENVIRONMENT: $REVIEWERS required reviewers, only the branch main."
