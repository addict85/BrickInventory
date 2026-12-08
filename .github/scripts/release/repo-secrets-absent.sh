#!/bin/bash
# The signing workflow is called with `secrets: inherit`: a repository secret of the same name as an
# environment secret would reach every job on main without approval. Lists the repository secrets
# with READ_TOKEN (REGELN_LESETOKEN, Secrets: Read-only) and stops on any release name.
# release-guard.js keeps NAMES in step with the secrets the Android workflows read.
set -euo pipefail
NAMES=(
  KEYSTORE_BASE64 KEYSTORE_PASSWORT KEY_ALIAS KEY_PASSWORT
  UPLOAD_KEYSTORE_BASE64 UPLOAD_KEYSTORE_PASSWORT UPLOAD_KEY_ALIAS UPLOAD_KEY_PASSWORT
  BESCHREIBUNG_SCHLUESSEL BESCHREIBUNG_PASS
  REGELN_LESETOKEN PLAY_SERVICE_ACCOUNT_JSON ETIKETT_TOKEN
)
if [ -z "${READ_TOKEN:-}" ]; then
  echo "::error title=Repository-Secrets nicht lesbar::REGELN_LESETOKEN is missing in the environment release (docs/ANDROID-RELEASE.md, step 6). Nothing is signed."
  exit 1
fi
if ! PRESENT=$(GH_TOKEN="$READ_TOKEN" gh api --paginate "repos/$GITHUB_REPOSITORY/actions/secrets?per_page=100" --jq '.secrets[].name'); then
  echo "::error title=Repository-Secrets nicht lesbar::REGELN_LESETOKEN cannot list the repository secrets; give it Secrets: Read-only (docs/ANDROID-RELEASE.md, step 6). Nothing is signed."
  exit 1
fi
FOUND=()
for NAME in "${NAMES[@]}"; do
  if printf '%s\n' "$PRESENT" | grep -qx "$NAME"; then FOUND+=("$NAME"); fi
done
if [ "${#FOUND[@]}" -gt 0 ]; then
  echo "::error title=Gleichnamige Repository-Secrets::${FOUND[*]} exist as repository secrets; every job on main reads them without approval. Delete them under Settings → Secrets and variables → Actions → Repository secrets (docs/ANDROID-RELEASE.md). Nothing is signed."
  exit 1
fi
echo "No repository secret carries the name of a release secret (${#NAMES[@]} checked)."
