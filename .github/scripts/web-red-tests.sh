#!/usr/bin/env bash
# Lists the red tests of the web suite as annotations and in the step summary, with their reason
# (.github/red-tests.awk); a run that is red without a red test gets the end of its log instead.
set -eu
log="${1:?test log}"
[ -f "$log" ] || { echo "No test log — the run failed before."; exit 0; }
# Both reporter forms: TAP (“not ok”) and spec (“✖ ”); which one writes depends on the Node version.
RED_PATTERN='^(not ok|✖ )'
{
  echo "## Rote Tests"
  echo '```'
  grep -E "$RED_PATTERN" "$log" || echo "(keine — der Lauf ist an etwas anderem gescheitert)"
  echo '```'
  grep -E '^(#|ℹ) (tests|pass|fail) ' "$log" || true
} >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
grep -E -m 20 -A 12 "$RED_PATTERN" "$log" || true
grep -E -m 20 "$RED_PATTERN" "$log" | while IFS= read -r line; do echo "::error title=Roter Test::${line}"; done
if grep -Eq "$RED_PATTERN" "$log"; then
  awk -f "$(dirname "$0")/../red-tests.awk" "$log" || true
else
  tail_text=$(tail -n 40 "$log" | tr '\n' '~' | sed 's/%/%25/g; s/\r/%0D/g; s/~/%0A/g')
  echo "::error title=Testlauf ohne einzelnen Fehlschlag::$tail_text"
fi
total=$(grep -E '^(#|ℹ) (tests|pass|fail) ' "$log" | tr '\n' ' ' || true)
echo "::notice title=Testsumme::${total:-no summary line — the run failed before the first test}"
