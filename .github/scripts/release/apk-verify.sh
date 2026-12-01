#!/bin/bash
# Checks exactly what would be published, with the tools and data of the built commit: release
# certificate, manifest, signed description, R8 losses and 16 KB alignment. Run in Android-App
# with the artifact apk-signiert under app/build/outputs. Env: REAL, TAG, COMMIT.
set -euo pipefail
A=app/build/outputs
APK="$A/apk/release/BrickInventory.apk"
# Outside the release the APK lies under a name that does not install.
if [ -f "$APK.probe-nicht-installieren" ]; then mv "$APK.probe-nicht-installieren" "$APK"; fi

# The release certificate is pinned in tools/release-certificate.sha256. A probe-signed APK must
# fail exactly there (exit 1), so the check runs on every build against a real apksigner output.
java -jar "$ANDROID_HOME/build-tools/37.0.0/lib/apksigner.jar" verify --print-certs "$APK" > "$RUNNER_TEMP/certificate.txt"
head -3 "$RUNNER_TEMP/certificate.txt"
RESULT=0
python3 tools/release-check.py certificate "$RUNNER_TEMP/certificate.txt" tools/release-certificate.sha256 || RESULT=$?
if [ "$REAL" = "true" ] && [ "$RESULT" != 0 ]; then
  echo "::error::The APK is not signed with the stored release certificate (tools/release-certificate.sha256). Nothing is published."
  exit 1
fi
if [ "$REAL" != "true" ] && [ "$RESULT" != 1 ]; then
  echo "::error::The probe-signed APK must fail on the release certificate, the check returned $RESULT."
  exit 1
fi

# Libraries bring their own components and permissions: every exported one is listed.
"$ANDROID_HOME/build-tools/37.0.0/aapt2" dump xmltree --file AndroidManifest.xml "$APK" > "$RUNNER_TEMP/manifest.txt"
python3 tools/manifest-check.py "$RUNNER_TEMP/manifest.txt" tools/manifest-exported.txt tools/manifest-permissions.txt

# The description carries the description key's signature and describes exactly this APK; the
# release must use a key the app names, otherwise that would only show on the devices.
T="$RUNNER_TEMP/description"; mkdir -p "$T"
jq -r .daten "$A/version-signiert.json" | base64 -d > "$T/data.json"
if jq -e .signatur "$A/version-signiert.json" >/dev/null; then
  echo "::error::The description carries a signature of the APK key again; it no longer belongs there."
  exit 1
fi
jq -r .beschreibungssignatur "$A/version-signiert.json" | base64 -d > "$T/description.sig"
openssl dgst -sha256 -verify "$A/description-key.pem" -signature "$T/description.sig" "$T/data.json"
# Exit 3: the app names no description key and so would accept no description.
KEY_RESULT=0
python3 tools/release-check.py key "$A/description-key.pem" core-resources/src/main/res/raw/description_key.pem || KEY_RESULT=$?
if [ "$KEY_RESULT" = 3 ]; then
  if [ "$REAL" = "true" ]; then
    echo "::error title=Beschreibungsschlüssel fehlt::description_key.pem is empty; the description would count with the APK key. Set it up first (Android-App/docs/RELEASE.md, “Beschreibungsschlüssel”). Nothing is published."
    exit 1
  fi
  echo "::warning title=Beschreibungsschlüssel fehlt::The app names no description key (Android-App/docs/RELEASE.md, “Beschreibungsschlüssel”); a release does not publish like that."
elif [ "$REAL" = "true" ] && [ "$KEY_RESULT" != 0 ]; then
  echo "::error::The app demands a description key, the description carries none of them (environment release-beschreibung). Nothing is published."
  exit 1
fi
python3 tools/release-check.py description "$T/data.json" "$APK" "$A/apk/release/output-metadata.json" "$COMMIT" \
  "https://github.com/$GITHUB_REPOSITORY/releases/download/$TAG"

# Read the finished APK, not the source: what R8 removes and how libraries are aligned is only there.
python3 tools/apk-check.py "$APK" */src/main/java
python3 tools/apk-alignment.py "$APK"
