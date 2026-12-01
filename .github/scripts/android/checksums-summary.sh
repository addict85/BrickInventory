#!/bin/bash
# Summarises new Gradle checksums without write access and without Gradle; the review of the
# proposal relies on it. Writes $RUNNER_TEMP/pruefsummen-zusammenfassung.md.
set -euo pipefail
git show HEAD:Android-App/gradle/verification-metadata.xml > "$RUNNER_TEMP/old.xml" 2>/dev/null || true
python3 Android-App/tools/verification-pin.py "$RUNNER_TEMP/new/verification-metadata.xml" ||
  echo "::warning title=Prüfsumme fehlt::A critical library has no SHA-256 (see above); the build will reject it."
python3 Android-App/tools/checksum-compare.py "$RUNNER_TEMP/old.xml" "$RUNNER_TEMP/new/verification-metadata.xml" \
  > "$RUNNER_TEMP/pruefsummen-zusammenfassung.md"
cat "$RUNNER_TEMP/pruefsummen-zusammenfassung.md" >> "$GITHUB_STEP_SUMMARY"
