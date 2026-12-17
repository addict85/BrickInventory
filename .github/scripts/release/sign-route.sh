#!/bin/bash
# The app signing key never lies in GitHub: the server trusts its signature via key attestation, so whoever
# took over the environment release would sign accepted updates. The release APK is signed offline by the
# owner (ANDROID_SIGNIERWEG=offline, the only real route); the CI signs the app bundle only with the upload
# key, Play App Signing holds the app key (docs/ANDROID-RELEASE.md, steps 7 and 8). Outside the release
# (REAL != true) two throwaway keys. Writes route and bundle_key.
set -euo pipefail
if [ "$REAL" != true ]; then ROUTE=probe; fi
case "${ROUTE:-offline}" in
  probe|offline) ROUTE=${ROUTE:-offline} ;;
  secret)
    echo "::error title=App-Schlüssel als Secret::ANDROID_SIGNIERWEG=secret is no longer supported: the app signing key does not belong in GitHub. Set ANDROID_SIGNIERWEG=offline, sign the APK offline and delete KEYSTORE_BASE64, KEYSTORE_PASSWORT, KEY_ALIAS and KEY_PASSWORT (docs/ANDROID-RELEASE.md, step 7). Nothing is signed."
    exit 1 ;;
  *) echo "::error::ANDROID_SIGNIERWEG=${ROUTE} is not offline. Nothing is signed."; exit 1 ;;
esac
case "${BUNDLE_KEY:-upload}" in
  upload) BUNDLE_KEY=upload ;;
  app)
    echo "::error title=Kein Upload-Schlüssel::ANDROID_AAB_SCHLUESSEL=app is no longer supported: the CI signs the app bundle only with the upload key, Play App Signing holds the app key. Remove the variable and store the UPLOAD_* secrets in the environment release (docs/ANDROID-RELEASE.md, step 8). Nothing is signed."
    exit 1 ;;
  *) echo "::error::ANDROID_AAB_SCHLUESSEL=${BUNDLE_KEY} is not upload. Nothing is signed."; exit 1 ;;
esac
{ echo "route=$ROUTE"; echo "bundle_key=$BUNDLE_KEY"; } >> "$GITHUB_OUTPUT"
echo "Signing route: $ROUTE, app bundle with the key: $BUNDLE_KEY"

S="$RUNNER_TEMP/keys"; (umask 077; mkdir -p "$S")
if [ "$ROUTE" = probe ]; then
  for PURPOSE in signing upload; do
    P=probe-$RANDOM$RANDOM
    keytool -genkeypair -keystore "$S/$PURPOSE.jks" -storepass "$P" -keypass "$P" \
      -alias probe -keyalg RSA -keysize 2048 -validity 1 -dname "CN=Probe $PURPOSE" >/dev/null
    if [ "$PURPOSE" = signing ]; then
      printf '%s' "$P" > "$S/ks_pass"; printf '%s' "$P" > "$S/key_pass"; printf probe > "$S/alias"
    else
      printf '%s' "$P" > "$S/upload_ks_pass"; printf '%s' "$P" > "$S/upload_key_pass"; printf probe > "$S/upload_alias"
    fi
  done
else
  # The owner stored the APK signed from this build run as pre-release signiert-<tag>; immutable
  # releases allow no replacement, so a second attempt is called …-2, …-3.
  O="$RUNNER_TEMP/offline"; mkdir -p "$O"
  PATTERN="^signiert-$(printf '%s' "$TAG" | sed 's/[.]/\\./g')(-[0-9]+)?\$"
  NAME=$(gh api "repos/$GITHUB_REPOSITORY/releases?per_page=100" \
    --jq '[.[] | select(.prerelease and (.draft | not))] | sort_by(.created_at) | .[].tag_name' | grep -E "$PATTERN" | tail -1 || true)
  if [ -z "$NAME" ]; then
    echo "::error title=Offline-Signatur fehlt::No pre-release signiert-$TAG. Sign the unsigned APK (SHA-256 $APK_EXPECTED) from the artifact apk-unsigniert of this build run offline and store it (docs/ANDROID-RELEASE.md, step 7), then restart this workflow by hand. The app bundle ($AAB_EXPECTED) is signed here with the upload key. Nothing is published."
    exit 1
  fi
  gh release download "$NAME" --repo "$GITHUB_REPOSITORY" -p BrickInventory.apk -D "$O"
  echo "APK signed offline from $NAME."
fi
