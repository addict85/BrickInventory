#!/bin/bash
# Stages the Baseline Profile from PROFILE_DIR and proposes it on one fixed branch per base. The
# artifact comes from a job that ran Gradle: only the two profile files, only rule lines.
set -euo pipefail
TARGET=Android-App/app/src/release/generated/baselineProfiles
for f in "$PROFILE_DIR"/*; do
  case "$(basename "$f")" in baseline-prof.txt|startup-prof.txt) ;; *) echo "::error::unexpected file $f"; exit 1 ;; esac
  if grep -Evq '^[HSP]*L[A-Za-z0-9_$/*<>-]+;(->[^[:space:]]+)?$' "$f"; then echo "::error::$f holds a line that is not a rule"; exit 1; fi
  install -m 644 "$f" "$TARGET/$(basename "$f")"
done
git add "$TARGET"
printf '%s\n' "Baseline Profile aus Lauf $GITHUB_RUN_ID (Start, Anmeldung, Hauptreiter)." > "$RUNNER_TEMP/text.md"
BRANCH="baseline-profile/$GITHUB_REF_NAME" TITLE="Baseline Profile erneuern (Lauf $GITHUB_RUN_ID)" \
  MESSAGE="Baseline Profile neu aufgenommen (Lauf $GITHUB_RUN_ID)" BODY_FILE="$RUNNER_TEMP/text.md" FORCE=1 \
  bash "$(dirname "$0")/propose.sh"
