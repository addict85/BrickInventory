#!/bin/bash
# ANDROID_SIGNIERWEG decides how signing happens (docs/ANDROID-RELEASE.md): offline – the owner
# signs outside GitHub and the run only checks; secret – key as environment secret (transition).
# Outside the release (REAL != true) two throwaway keys, so the upload-key route runs on every build.
# Writes route and bundle_key.
set -euo pipefail
if [ "$REAL" != true ]; then ROUTE=probe; BUNDLE_KEY=upload; fi
case "${ROUTE:-secret}" in
  probe|offline) ;;
  secret)
    ROUTE=secret
    echo "::warning title=Schlüssel als Secret::The release key is a GitHub secret. Switch to ANDROID_SIGNIERWEG=offline and delete the secrets (docs/ANDROID-RELEASE.md, step 7)." ;;
  *) echo "::error::ANDROID_SIGNIERWEG=“$ROUTE” is neither offline nor secret. Nothing is signed."; exit 1 ;;
esac
# Play App Signing with its own upload key is the default; `app` is only an explicit way back.
case "${BUNDLE_KEY:-upload}" in
  upload) BUNDLE_KEY=upload ;;
  app)
    echo "::warning title=Kein Upload-Schlüssel::ANDROID_AAB_SCHLUESSEL=app: the app bundle carries the app key. Register an upload key with Google Play and remove the variable (docs/ANDROID-RELEASE.md, step 8)." ;;
  *) echo "::error::ANDROID_AAB_SCHLUESSEL=“$BUNDLE_KEY” is neither upload nor app. Nothing is signed."; exit 1 ;;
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
elif [ "$ROUTE" = offline ]; then
  # The owner stored the files signed from this build run as pre-release signiert-<tag>; immutable
  # releases allow no replacement, so a second attempt is called …-2, …-3.
  O="$RUNNER_TEMP/offline"; mkdir -p "$O"
  PATTERN="^signiert-$(printf '%s' "$TAG" | sed 's/[.]/\\./g')(-[0-9]+)?\$"
  NAME=$(gh api "repos/$GITHUB_REPOSITORY/releases?per_page=100" \
    --jq '[.[] | select(.prerelease and (.draft | not))] | sort_by(.created_at) | .[].tag_name' | grep -E "$PATTERN" | tail -1 || true)
  if [ -z "$NAME" ]; then
    echo "::error title=Offline-Signatur fehlt::No pre-release signiert-$TAG. Sign the unsigned APK (SHA-256 $APK_EXPECTED) and bundle ($AAB_EXPECTED) from the artifact apk-unsigniert of this build run offline and store them (docs/ANDROID-RELEASE.md, “Offline signieren”), then restart this workflow by hand. Nothing is published."
    exit 1
  fi
  gh release download "$NAME" --repo "$GITHUB_REPOSITORY" -p BrickInventory.apk -p app-release.aab -D "$O"
  echo "Signed offline from $NAME."
fi
