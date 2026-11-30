#!/usr/bin/env bash
# Lists what was red in the Android unit-test log as annotations and in the step summary: the raw
# log and the reports cannot be fetched from outside. A compile error counts as red too.
set -eu
log="${1:?test log}"
[ -f "$log" ] || { echo "No test log — the run failed before."; exit 0; }
{
  echo "## Rote Tests"
  echo ""
  echo '```'
  grep -E '(FAILED$|^e: |error:)' "$log" || echo "(keine — der Lauf ist an etwas anderem gescheitert)"
  echo '```'
  grep -E '[0-9]+ tests completed' "$log" || true
} >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
if grep -Eq '(FAILED$|^e: )' "$log"; then
  grep -E -m 20 '(FAILED$|^e: )' "$log" | while IFS= read -r line; do echo "::error title=Android rot::${line}"; done
else
  tail_text=$(tail -n 40 "$log" | tr '\n' '~' | sed 's/%/%25/g; s/\r/%0D/g; s/~/%0A/g')
  echo "::error title=Lauf rot ohne einzelnen Fehlschlag::$tail_text"
fi
total=$(grep -E '[0-9]+ tests completed' "$log" | tr '\n' ' ' || true)
echo "::notice title=Testsumme::${total:-no summary line — the run failed before the first test}"
