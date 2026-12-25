#!/usr/bin/env bash
# Time of an incremental debug build after a change inside core-ui that leaves its ABI alone: the most
# common edit while working on screens. A second build must reuse the configuration cache and compile
# core-ui alone, not every module above it; a plugin or a build script that breaks either shows as time.
# Usage (in Android-App/): incremental-build-time.sh <limit in seconds>
set -euo pipefail
limit="${1:?limit in seconds}"
file=core-ui/src/main/java/ch/brickinventoryapp/ui/LoadingIndicator.kt
log="${RUNNER_TEMP:-/tmp}/incremental-build.log"
trap 'git checkout -- "$file"' EXIT

# Warm up: daemon, configuration cache and the outputs of an unchanged tree.
./gradlew --console=plain :app:assembleDebug > /dev/null
echo "@Suppress(\"unused\") private val incrementalProbe = \"$(date +%s%N)\"" >> "$file"
start=$(date +%s%N)
./gradlew --console=plain :app:assembleDebug | tee "$log"
seconds=$(( ($(date +%s%N) - start) / 1000000000 ))

grep -q 'Reusing configuration cache' "$log" || { echo "::error title=Konfigurations-Cache::second build did not reuse it"; exit 1; }
# Which modules compiled Kotlin again: only core-ui should, a non-ABI change need not reach the others.
# A note, not a failure: the time is the limit, this names the likely cause when it is exceeded.
recompiled=$(grep -E '^> Task :[^:]+:compileDebugKotlin$' "$log" | grep -v ':core-ui:' || true)
echo "Incremental build after a core-ui change: ${seconds} s (limit ${limit} s)" | tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}"
[ -z "$recompiled" ] || echo "::warning title=Inkrementeller Build::compiled beyond core-ui: $(echo $recompiled)"
[ "$seconds" -le "$limit" ] || { echo "::error title=Inkrementeller Build::${seconds} s over the limit of ${limit} s"; exit 1; }
