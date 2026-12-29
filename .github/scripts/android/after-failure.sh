#!/bin/bash
# After a red build job: names the differing screenshots (the comparison image is only an
# artifact) and the red tests from TEST_LOG, so the log says what to look at. Run in Android-App.
for actual in */build/outputs/roborazzi/*_actual.png; do
  [ -f "$actual" ] || continue
  name=$(basename "$actual" _actual.png)
  ref=$(find "${actual%%/*}/src/test/screenshots" -name "$name.png" -print -quit)
  [ -f "$ref" ] || continue
  pixels=$(compare -metric AE "$ref" "$actual" null: 2>&1 || true)
  echo "::warning title=Screenshot differs::$name: $pixels pixels differ"
done
bash "$(dirname "$0")/../android-red-tests.sh" "$1"
