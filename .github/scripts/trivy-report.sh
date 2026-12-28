#!/bin/bash
# Puts a Trivy table (first argument) into the log and the run summary under the title (second
# argument): the table is the reason a run is red, and the log alone is hard to find.
[ -f "$1" ] || exit 0
cat "$1"
{ echo "## $2 (Trivy)"; echo '```'; cat "$1"; echo '```'; } >> "$GITHUB_STEP_SUMMARY"
if grep -qE 'Total: [1-9]' "$1"; then
  echo "::warning title=Vulnerabilities in ${2%%@*}::Trivy reports fixable vulnerabilities from high on, see the summary."
fi
