#!/bin/bash
# Checks what goes to Google Play, with the tools and data of the built commit: the signed bundle must
# not carry the app signing certificate (Play signs with it, GitHub never holds it), and the release
# APK built from the same commit is read for manifest, R8 losses and 16 KB alignment. The APK is only
# looked at, never signed or published. Run in Android-App; env APK_SUM, AAB_SUM.
set -euo pipefail
APK=app/build/outputs/apk/release/app-release-unsigned.apk
AAB=app/build/signed/bundle/release/app-release.aab
bash ../.github/scripts/release/sums.sh "$APK_SUM" "$APK" "$AAB_SUM" "$AAB"

keytool -printcert -jarfile "$AAB" > "$RUNNER_TEMP/bundle-certificate.txt"
if ! python3 tools/release-check.py bundle "$RUNNER_TEMP/bundle-certificate.txt" tools/release-certificate.sha256; then
  echo "::error::The app bundle carries the app signing certificate or none at all (tools/release-certificate.sha256). Nothing is delivered."
  exit 1
fi

# Libraries bring their own components and permissions: every exported one is listed.
"$ANDROID_HOME/build-tools/37.0.0/aapt2" dump xmltree --file AndroidManifest.xml "$APK" > "$RUNNER_TEMP/manifest.txt"
python3 tools/manifest-check.py "$RUNNER_TEMP/manifest.txt" tools/manifest-exported.txt tools/manifest-permissions.txt

# Read the built result, not the source: what R8 removes and how libraries are aligned is only there.
python3 tools/apk-check.py "$APK" */src/main/java
python3 tools/apk-alignment.py "$APK"
