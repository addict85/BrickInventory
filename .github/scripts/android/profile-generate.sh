#!/bin/bash
# Records the Baseline Profile with the run's account (run in Android-App). A profile without the
# main tabs or the set detail would drop their rules from the release: the generator fails a sign-in
# or journey that does not reach them, and the profile must name their code.
set -euo pipefail
chmod +x gradlew
bash "$(dirname "$0")/gradle-retry.sh" "$RUNNER_TEMP/profile.log" :app:generateBaselineProfile \
  -Pandroid.testoptions.manageddevices.emulator.gpu=swiftshader_indirect \
  "-Pandroid.testInstrumentationRunnerArguments.server=$PROFILE_SERVER" \
  "-Pandroid.testInstrumentationRunnerArguments.user=$PROFILE_USER" \
  "-Pandroid.testInstrumentationRunnerArguments.password=$PROFILE_PASSWORD" \
  "-Pandroid.testInstrumentationRunnerArguments.fingerprint=$PROFILE_FINGERPRINT"
profile=app/src/release/generated/baselineProfiles/baseline-prof.txt
for area in catalog finances; do
  grep -q "^[HSP]*Lch/brickinventoryapp/$area/" "$profile" || { echo "::error::no rules for the $area tab"; exit 1; }
done
for screen in collection/ui/screens/SetDetailScreenKt collection/ui/screens/BarcodeScannerScreenKt \
  collection/ui/screens/WantedListScreenKt finances/ui/screens/VouchersSubpageKt account/ui/screens/SettingsScreenKt; do
  grep -q "^[HSP]*Lch/brickinventoryapp/$screen" "$profile" || { echo "::error::no rules for $screen"; exit 1; }
done
