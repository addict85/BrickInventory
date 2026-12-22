#!/bin/bash
# Runs the Macrobenchmarks of the module baselineprofile on the emulator Gradle creates, signed in with
# the run's account (run in Android-App), and holds the medians against the last runs (benchmark-gate.json).
# EMULATOR is suppressed on purpose: the reference runs come from this emulator, not from a phone.
# BENCHMARK_HISTORY: the reference runs; BENCHMARK_RECORD set: a passing run is appended there.
set -euo pipefail
chmod +x gradlew
bash "$(dirname "$0")/gradle-retry.sh" "$RUNNER_TEMP/benchmark.log" :baselineprofile:pixel6Api34ProfileBenchmarkReleaseAndroidTest \
  -Pandroid.testoptions.manageddevices.emulator.gpu=swiftshader_indirect \
  -Pandroid.testInstrumentationRunnerArguments.androidx.benchmark.enabledRules=Macrobenchmark \
  -Pandroid.testInstrumentationRunnerArguments.androidx.benchmark.suppressErrors=EMULATOR \
  "-Pandroid.testInstrumentationRunnerArguments.server=$PROFILE_SERVER" \
  "-Pandroid.testInstrumentationRunnerArguments.user=$PROFILE_USER" \
  "-Pandroid.testInstrumentationRunnerArguments.password=$PROFILE_PASSWORD" \
  "-Pandroid.testInstrumentationRunnerArguments.fingerprint=$PROFILE_FINGERPRINT"
mapfile -t results < <(find baselineprofile/build/outputs -name '*benchmarkData.json')
if [ "${#results[@]}" -eq 0 ]; then echo "::error::no benchmark results"; exit 1; fi
record=()
if [ -n "${BENCHMARK_RECORD:-}" ]; then record=(--record "$BENCHMARK_RECORD" --sha "${GITHUB_SHA:-}"); fi
node ../.github/scripts/android/benchmark-check.js baselineprofile/benchmark-gate.json \
  --history "${BENCHMARK_HISTORY:?}" "${record[@]}" "${results[@]}"
