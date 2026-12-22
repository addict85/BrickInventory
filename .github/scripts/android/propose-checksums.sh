#!/bin/bash
# Stages the pinned verification metadata (made without write access in checksums-summary), the
# keyring, the lock files of existing modules and the license reports, and proposes them as a pull request.
# A foreign path in the artifact stays out.
set -euo pipefail
NEW="$RUNNER_TEMP/checksums"
SUMMARY="$RUNNER_TEMP/summary"
install -m 644 "$SUMMARY/new/verification-metadata.xml" Android-App/gradle/verification-metadata.xml
for f in "$NEW"/verification-keyring.*; do install -m 644 "$f" Android-App/gradle/; done
for f in "$RUNNER_TEMP"/locks/*/gradle.lockfile; do
  m=$(basename "$(dirname "$f")")
  if [ -d "Android-App/$m" ] && printf '%s' "$m" | grep -Eq '^[a-z-]+$'; then install -m 644 "$f" "Android-App/$m/gradle.lockfile"; fi
done
# The free build's lock file and both license reports: fixed paths only, nothing else of the artifact.
for rel in app/gradle-foss.lockfile app/src/play/assets/third_party_licenses.json app/src/foss/assets/third_party_licenses.json; do
  if [ -f "$RUNNER_TEMP/locks/$rel" ]; then
    mkdir -p "$(dirname "Android-App/$rel")"
    install -m 644 "$RUNNER_TEMP/locks/$rel" "Android-App/$rel"
    git add "Android-App/$rel"
  fi
done
git add Android-App/gradle/verification-metadata.xml Android-App/gradle/verification-keyring.* Android-App/*/gradle.lockfile
head -c 60000 "$SUMMARY/checksums-summary.md" > "$RUNNER_TEMP/text.md"
BRANCH="checksums/$GITHUB_RUN_ID" TITLE="Gradle-Prüfsummen erneuern (Lauf $GITHUB_RUN_ID)" \
  MESSAGE="Gradle-Prüfsummen erneuert (Lauf $GITHUB_RUN_ID)" BODY_FILE="$RUNNER_TEMP/text.md" \
  bash "$(dirname "$0")/propose.sh"
