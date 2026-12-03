#!/bin/bash
# Commits the staged files of a proposal on its own branch BRANCH and opens a pull request
# against GITHUB_REF_NAME, never a push onto the branch of the run: checksums and profiles decide
# what the build accepts and compiles, so a human reviews them. TITLE, MESSAGE, BODY_FILE;
# FORCE=1 pushes anew onto a fixed branch and keeps an open pull request instead of doubling it.
set -euo pipefail
if git diff --cached --quiet; then echo "$TITLE: unverändert." >> "$GITHUB_STEP_SUMMARY"; exit 0; fi
git diff --cached --stat >> "$GITHUB_STEP_SUMMARY"
git switch -c "$BRANCH"
git -c user.name='github-actions[bot]' -c user.email='41898282+github-actions[bot]@users.noreply.github.com' \
  commit -q -m "$MESSAGE"
if [ "${FORCE:-}" = 1 ]; then
  git push --force origin "HEAD:refs/heads/$BRANCH"
  if [ -n "$(gh pr list --head "$BRANCH" --base "$GITHUB_REF_NAME" --state open --json number --jq '.[].number')" ]; then
    echo "Offener Pull-Request für $BRANCH aktualisiert." >> "$GITHUB_STEP_SUMMARY"
    exit 0
  fi
else
  git push origin "HEAD:refs/heads/$BRANCH"
fi
printf '\n\nDie CI startet für diesen Zweig nicht von selbst: Pull-Request schliessen und wieder öffnen oder den Workflow auf dem Zweig von Hand anstossen.\n' >> "$BODY_FILE"
if gh pr create --base "$GITHUB_REF_NAME" --head "$BRANCH" --title "$TITLE" --body-file "$BODY_FILE"; then
  echo "Pull-Request für $BRANCH angelegt." >> "$GITHUB_STEP_SUMMARY"
else
  echo "::warning::Branch $BRANCH is ready, the pull request could not be created (Settings → Actions → General: Allow GitHub Actions to create and approve pull requests). Propose it by hand."
fi
