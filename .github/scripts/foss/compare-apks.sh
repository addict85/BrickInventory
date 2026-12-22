#!/bin/bash
# Two APKs of the same source must be the same bytes apart from the signature (docs/REPRODUCIBLE-BUILDS.md).
#   compare-apks.sh unsigned A.apk B.apk      two unsigned builds: byte for byte
#   compare-apks.sh signed RELEASE.apk B.apk  a published APK against an unsigned rebuild: apksigcopier copies
#                                             the signature onto the rebuild and checks that it verifies
# On a difference diffoscope writes $RUNNER_TEMP/diffoscope.html for the artifact.
set -euo pipefail
MODE=$1 A=$2 B=$3
case "$MODE" in
  unsigned) cmp -s "$A" "$B" && SAME=yes || SAME=no ;;
  signed) apksigcopier compare "$A" --unsigned "$B" && SAME=yes || SAME=no ;;
  *) echo "usage: compare-apks.sh unsigned|signed A B" >&2; exit 2 ;;
esac
if [ "$SAME" = yes ]; then
  echo "Reproduziert ($MODE): $(basename "$A") = $(basename "$B"), $(sha256sum "$B" | cut -d' ' -f1)" >> "$GITHUB_STEP_SUMMARY"
  exit 0
fi
echo "::error::$(basename "$A") and $(basename "$B") differ beyond the signature; diffoscope report in the artifact."
diffoscope --html "$RUNNER_TEMP/diffoscope.html" --max-report-size 20000000 "$A" "$B" || true
exit 1
