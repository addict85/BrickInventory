#!/bin/bash
# Commits the staged files of a proposal on its own branch BRANCH and opens a pull request
# against GITHUB_REF_NAME, never a push onto the branch of the run: checksums and profiles decide
# what the build accepts and compiles, so a human reviews them. TITLE, MESSAGE, BODY_FILE;
# FORCE=1 pushes anew onto a fixed branch and keeps an open pull request instead of doubling it.
set -euo pipefail
if git diff --cached --quiet; then echo "$TITLE: unchanged." >> "$GITHUB_STEP_SUMMARY"; exit 0; fi
git diff --cached --stat >> "$GITHUB_STEP_SUMMARY"
git switch -c "$BRANCH"
git -c user.name='github-actions[bot]' -c user.email='41898282+github-actions[bot]@users.noreply.github.com' \
  commit -q -m "$MESSAGE"
if [ "${FORCE:-}" = 1 ]; then
  git push --force origin "HEAD:refs/heads/$BRANCH"
  if [ -n "$(gh pr list --head "$BRANCH" --base "$GITHUB_REF_NAME" --state open --json number --jq '.[].number')" ]; then
    echo "Open pull request for $BRANCH updated." >> "$GITHUB_STEP_SUMMARY"
    exit 0
  fi
else
  git push origin "HEAD:refs/heads/$BRANCH"
fi
printf '\n\nCI does not start for this branch by itself: close and reopen the pull request, or start the workflow on the branch by hand.\n' >> "$BODY_FILE"
if gh pr create --base "$GITHUB_REF_NAME" --head "$BRANCH" --title "$TITLE" --body-file "$BODY_FILE"; then
  echo "Pull request for $BRANCH created." >> "$GITHUB_STEP_SUMMARY"
else
  echo "::warning::Branch $BRANCH is ready, the pull request could not be created (Settings → Actions → General: Allow GitHub Actions to create and approve pull requests). Propose it by hand."
fi
