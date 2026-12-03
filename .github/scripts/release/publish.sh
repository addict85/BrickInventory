#!/bin/bash
# Publishes the signed APK as an immutable release of tag SOURCE (COMMIT): attachments come raw,
# without account or expiry, and /releases/latest/download/ follows the version marked “Latest”.
# Runs in Android-App with write access, so it uses no tool from the repository.
set -euo pipefail
APK=app/build/outputs/apk/release/BrickInventory.apk
DESCRIPTION=app/build/outputs/version-signiert.json
LINK="https://github.com/$GITHUB_REPOSITORY/releases/latest/download/BrickInventory.apk"
# New installations check against the pinned value, not against GitHub.
CERT=$(grep -Eo '^[0-9a-f]{64}' tools/release-certificate.sha256 | head -1)

META=app/build/outputs/apk/release/output-metadata.json
if [ ! -f "$META" ]; then
  echo "::error::$META is missing — without AGP's values this could only guess."
  exit 1
fi
V_CODE=$(jq -r '.elements[0].versionCode' "$META")
V_NAME=$(jq -r '.elements[0].versionName' "$META")
if ! printf '%s' "$V_CODE" | grep -Eq '^[0-9]+$'; then
  echo "::error::versionCode from $META is \"$V_CODE\" — not a number."
  exit 1
fi
if [ -z "$V_NAME" ] || [ "$V_NAME" = null ]; then
  echo "::error::versionName from $META is empty."
  exit 1
fi

# The rule of version-above.sh again, here under the concurrency group right before creation.
if ! LATEST=$(gh api "repos/$GITHUB_REPOSITORY/releases/latest" --jq .tag_name) || [ -z "$LATEST" ]; then
  echo "::error::The release marked “Latest” could not be read. Nothing is published."
  exit 1
fi
OLD="$RUNNER_TEMP/version-old.json"
if gh release download "$LATEST" -p version-signiert.json -O "$RUNNER_TEMP/old.json" --clobber ||
   gh release download apk-neuste -p version-signiert.json -O "$RUNNER_TEMP/old.json" --clobber; then
  jq -r .daten "$RUNNER_TEMP/old.json" | base64 -d > "$OLD"
elif ! gh release download apk-neuste -p version.json -O "$OLD" --clobber; then
  OLD=
fi
if [ -n "$OLD" ]; then
  OLD_CODE=$(jq -r '.versionCode' "$OLD")
  OLD_COMMIT=$(jq -r '.commit' "$OLD")
  if ! printf '%s' "$OLD_CODE" | grep -Eq '^[0-9]+$' || [ "$V_CODE" -lt "$OLD_CODE" ] ||
     { [ "$V_CODE" -eq "$OLD_CODE" ] && [ "$OLD_COMMIT" != "$COMMIT" ]; }; then
    echo "::error::versionCode $V_CODE does not follow the published $OLD_CODE ($OLD_COMMIT). Nothing is published."
    exit 1
  fi
fi

# The signed description points to BrickInventory-<versionCode>.apk; BrickInventory.apk is the
# same file under the name of the fixed link.
VERSIONED="BrickInventory-${V_CODE}.apk"
cp "$APK" "$RUNNER_TEMP/$VERSIONED"
TEXT="Gebaut aus dem Etikett \`$SOURCE\` ($COMMIT), Fassung $V_CODE, am $(date -u '+%d.%m.%Y %H:%M UTC').

Signierzertifikat SHA-256: \`$CERT\`
Vor einer Neuinstallation prüfen: apksigner verify --print-certs BrickInventory.apk
(die Zeile „certificate SHA-256 digest“ muss genau diesen Wert zeigen).
Herkunft prüfen: gh attestation verify BrickInventory.apk --repo $GITHUB_REPOSITORY --signer-workflow $GITHUB_REPOSITORY/.github/workflows/android-attestation.yml

Direkter Download (immer die neuste Fassung, kein Zip):
$LINK"
if ! gh release view "$SOURCE" >/dev/null 2>&1; then
  gh release create "$SOURCE" "$RUNNER_TEMP/$VERSIONED" "$APK" "$DESCRIPTION" \
    --verify-tag --latest --title "BrickInventory $V_NAME" --notes "$TEXT"
  REMOTE_DESCRIPTION="$DESCRIPTION"
else
  # Repeated run: the release accepts nothing any more, it is only compared. The description
  # carries a new signature per run; it only has to be there.
  for NAME in "$VERSIONED" BrickInventory.apk; do
    if ! gh release download "$SOURCE" -p "$NAME" -O "$RUNNER_TEMP/existing-$NAME" ||
       ! cmp -s "$RUNNER_TEMP/existing-$NAME" "$APK"; then
      echo "::error::$SOURCE carries no or a different $NAME; an immutable release accepts no attachment. Set a new tag, only the tag, no release."
      exit 1
    fi
  done
  REMOTE_DESCRIPTION="$RUNNER_TEMP/existing-signiert.json"
  if ! gh release download "$SOURCE" -p version-signiert.json -O "$REMOTE_DESCRIPTION"; then
    echo "::error::$SOURCE carries no version-signiert.json; without it no app finds the update. Set a new tag."
    exit 1
  fi
fi

# Ask back for every attachment instead of trusting `gh`: an aborted upload would otherwise
# yield a link to half an APK.
for PAIR in "$VERSIONED=$APK" "BrickInventory.apk=$APK" "version-signiert.json=$REMOTE_DESCRIPTION"; do
  NAME=${PAIR%%=*}; LOCAL=$(stat -c%s "${PAIR#*=}")
  REMOTE=$(gh release view "$SOURCE" --json assets --jq ".assets[] | select(.name==\"$NAME\") | .size")
  if [ "$REMOTE" != "$LOCAL" ]; then
    echo "::error::$SOURCE reports $REMOTE bytes for $NAME, locally there are $LOCAL. Attachment incomplete; set a new tag."
    exit 1
  fi
done

{
  echo "## APK zum direkten Herunterladen"
  echo ""
  echo "**$LINK**"
  echo ""
  echo "| | |"
  echo "| --- | --- |"
  echo "| Groesse | $(stat -c%s "$APK") Bytes |"
  echo "| Fassung | $V_CODE ($V_NAME) |"
  echo "| Gebaut aus | \`$SOURCE\` ($COMMIT) |"
  echo ""
  echo "> Kein Zip: Ein Release-Anhang wird roh ausgeliefert. Der Link folgt"
  echo "> der als „Latest“ markierten Release und braucht kein GitHub-Konto."
} >> "$GITHUB_STEP_SUMMARY"
