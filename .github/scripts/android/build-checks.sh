#!/bin/bash
# Checks that need no Gradle run before the build: the wrapper is complete and its distribution
# checksum is the official one, and crypto, network and security libraries carry a checksum per
# artifact, never a group key. Run in Android-App.
set -eu
for f in gradlew gradlew.bat gradle/wrapper/gradle-wrapper.jar gradle/wrapper/gradle-wrapper.properties; do
  [ -f "$f" ] || { echo "::error::Missing in the repository: $f"; exit 1; }
done
chmod +x gradlew
python3 tools/gradle-wrapper-check.py gradle/wrapper/gradle-wrapper.properties
python3 tools/verification-pin.py --check gradle/verification-metadata.xml
