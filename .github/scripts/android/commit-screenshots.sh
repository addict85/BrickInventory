#!/bin/bash
# Checks in the recorded reference images on the branch of the run (never main, see the job's if).
# An image is never executed; only PNG files pass, and the merge to main shows them in the review.
set -euo pipefail
# The references also lie in subfolders (screenshots/overflow): a list of the top level alone would pass their
# removal by the workflow and leave the tests without an image.
find Android-App/*/src/test/screenshots docs/screenshots/android -type f -print0 | while IFS= read -r -d '' f; do
  [ "$(head -c 8 "$f" | od -An -tx1 | tr -d ' \n')" = "89504e470d0a1a0a" ] || { echo "::error::$f is not a PNG"; exit 1; }
done
git config user.name 'github-actions[bot]'
git config user.email '41898282+github-actions[bot]@users.noreply.github.com'
git add 'Android-App/*/src/test/screenshots/*.png' 'docs/screenshots/android/*.png'
if git diff --cached --quiet; then echo "Screenshots unchanged."; exit 0; fi
git diff --cached --stat >> "$GITHUB_STEP_SUMMARY"
git commit -m "Record the reference screenshots (run $GITHUB_RUN_ID)"
git push origin "HEAD:$GITHUB_REF_NAME"
