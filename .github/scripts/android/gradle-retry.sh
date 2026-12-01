#!/bin/bash
# Runs ./gradlew with the given arguments and tees the output to LOG (first argument). Gradle keeps
# a missing plugin artifact for 24 h in the shared cache, so a plain retry hits the same miss:
# one retry asks the repositories again (--refresh-dependencies); any other error stays red.
set -o pipefail
LOG=$1; shift
run() { ./gradlew --no-daemon "$@" 2>&1 | tee "$LOG"; }
if ! run "$@"; then
  if grep -q 'could not resolve plugin artifact' "$LOG"; then
    echo "::warning title=Gradle-Plugin-Registry::Plugin artifact not loaded, one retry"
    run "$@" --refresh-dependencies
  else
    exit 1
  fi
fi
