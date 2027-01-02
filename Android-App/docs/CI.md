# CI, tests and dependencies

*[Deutsch](CI.de.md) · English*

What the Android runs check, how the tests are split and how dependencies are updated. Entry point: [README.md](../README.md).

## Continuous integration

`.github/workflows/android.yml` in the root directory of the repository runs on
every push that touches `Android-App/`. The job `build` does one after the other:

1. Check the wrapper and the Gradle checksum
2. `testDebugUnitTest :core-model:test` including screenshots (`verifyRoborazziDebug`,
   without checked-in references `recordRoborazziDebug`)
3. Test coverage across all modules (Kover: `koverXmlReportApp koverVerifyApp`, lower limit
   `COVERAGE_MIN` in `build.gradle.kts`; it may rise, never fall), then: Room schema checked in?
4. `assembleRelease bundleRelease`, then the download size for arm64 from the bundle
   (`.github/scripts/android/bundle-size.py`: everything except the libraries of the other ABIs, which Play
   splits off per device). More than 3 % above the reference of `main` (Actions cache) is red; a push to
   `main` stores the new reference.
5. `:app:lintRelease` (warnings are errors) and `detekt` (baseline empty), then
   `-PcomposeCompilerReports=true composeStabilityCheck`: in the feature modules no unstable parameter
   and no non-skippable composable, except what `config/compose-stability-exceptions.txt` names with
   a reason
6. Report how far the dependencies lag behind (`tools/versions-check.py`)
7. Mutation tests: `:core-security:pitest :core-network:pitest :core-offline:pitest :core-data-sync:pitest :core-auth:pitest :core-data:pitest :core-data-remote:pitest :core-state:pitest :core-data-collection:pitest :core-data-share:pitest :core-ui-state:pitest`
   (`build-logic/…/Mutation.kt`); red below the threshold in the module's build
   script; the score is in the summary of the run
   (written by the pitest task itself). In core-offline only the JVM tests run (Room
   and SQLCipher tests need Robolectric). In core-data-sync pitest mutates the outbox
   (without the WorkManager worker) and runs only its pure JVM tests
   (`targetTests` in the build script): the other tests need Robolectric or the
   test server, and neither runs in the pitest minions. The interfaces to the server
   are proxies there (`ServerSenderTest`), the outbox lies in memory (`OutboxBench`).
   In core-data pitest mutates the shared rules of the repositories (`data.repository`) and the
   session signals (`data.session`) and runs only `RepositoryRulesTest`, which needs neither Robolectric
   nor a test server. Token store and server trust in core-data-remote are checked by the
   Robolectric tests; their counter-checks are in the header. In core-data-remote pitest mutates only `safeCall`
   (part of `data.repository` until it was split off) and runs only `SafeCallTest`; the other tests
   of the module need Robolectric or the test server.
   In core-state, core-data-collection, core-data-share and core-ui-state pitest mutates the whole
   module with the threshold 80 %; tests with Robolectric or the test server are listed there under `excludedTests`.

The job `incremental-build` additionally measures an incremental debug build after a change in
`core-ui` that does not touch its ABI (`.github/scripts/android/incremental-build-time.sh`): the second
run must reuse the configuration cache and stay below the limit in the workflow (90 s,
a first value, to be set to the measured value with headroom after the first runs). Locally
`gradle-profiler --benchmark --scenario-file tools/performance/incremental-core-ui.scenarios` measures the same.
Configuration and build cache are on in `gradle.properties`; a configuration cache problem
breaks the build (`problems=fail`); only `resolveLockedClasspaths` is explicitly exempt.

The steps themselves are scripts under `.github/scripts/android/` and
`.github/scripts/release/`; Web-App/test/ops/ci-scripts.test.js and
`tools/release-paths.test.js` run them with stand-ins. The Python checks
(`manifest-check.py`, `release-check.py`, `checksum-compare.py`) have their tests next to them
(`tools/*.test.js`); they run without Gradle in the job `contract`.

The job `changes` (dorny/paths-filter) decides with a path list for push
and pull request whether the run has anything to do; tags and manual runs
always build. Common steps (JDK, Gradle wrapper, Gradle with a read-only
cache) are in `.github/actions/android-setup`.

The test and lint reports
are attached to the run as artefacts (also on a red run — that is exactly when they are needed).

The release APK lies unsigned in the artefact `apk-unsigniert` for only one day: the app is distributed only
via Google Play. The APK of a build is checked (manifest, R8, 16 KB alignment), but neither
signed nor published; the
releases up to the switch-over on 17 Dec 2026 still carry APK attachments, new releases only an
entry without an attachment. The former link `…/releases/latest/download/BrickInventory.apk` has
ended with 404 since then.

**Publishing:** on the desired state of `main`

```
git tag android-v2026.12.17 origin/main
git push origin android-v2026.12.17
```

The run for the tag builds, signs the bundle as a trial with a throwaway key and checks
bundle and APK; afterwards `android-release.yml` starts **from `main`**, signs the bundle with the
upload key (after approval in the environment `release`), checks it, attests its
provenance, delivers it to Google Play and creates the release entry. What must be configured for this in GitHub and
Play is in `docs/ANDROID-RELEASE.md`.

Signing happens in `android-signing.yml` (job *Bundle signieren*), which only receives the unsigned bundle
from the build run, checked against its checksum, and executes no project code (only
`.github/scripts/release`, no Gradle; `jarsigner` from the runner's JDK). Real signing is done only by
`android-release.yml`, which always runs in the version of `main`: the environment `release` allows
only the branch `main`, and a tag with its own workflow gets no key. The four
secrets `UPLOAD_KEYSTORE_BASE64`, `UPLOAD_KEYSTORE_PASSWORT`, `UPLOAD_KEY_ALIAS` and
`UPLOAD_KEY_PASSWORT` lie in `release`, as does `PLAY_SERVICE_ACCOUNT_JSON` (mandatory); the
app signing key lies only with Google Play and offline with the owner. Afterwards *Bundle
und APK prüfen* checks without a key that the bundle does not carry the app certificate, and checks the APK
of the same build; only then does `play` deliver — again after approval.

## Tests

```bash
./gradlew testDebugUnitTest :core-model:test
```

The tests lie next to the code of their module, including the screenshots of an area
(`<area>/src/test`, `*PhotoGridTest` and `*PhotoVariantsTest`); only what checks several
areas together (app frame, flows, structure) lies in `app/src/test`.
Common test helpers: the testFixtures of `core-ui` (`PhotoStudio`, `SampleImages`,
`ImageRequests`, `driveUntil`) and of `core-state` (`SampleWorld`, `ContextTexts`,
`noActions`). Robolectric and Roborazzi run on the JVM. Device tests lie in
`src/androidTest` of `app` (start, setup, sign-in, adding a set, offline hint, tab bar), `core-offline` (SQLCipher, migrations) and
`core-security` (keystore) and run in the CI job `device-tests` on an emulator with API 34.
The job `device-matrix` additionally runs the device tests of `core-security`, `core-offline` and
`core-data-sync` (keystore, encrypted stock, stock lock, outbox) on
API 30 (minSdk) and API 36; locally `./gradlew :core-security:pixel6Api30DebugAndroidTest`.

Every area has `@Preview`s of its screens (content, empty, loading, error) in
`src/debug`; Roborazzi photographs every preview (build-logic,
`PreviewScreenshotConvention`), and the references lie in `<area>/src/test/screenshots`.
Record anew: `./gradlew :feature-…:recordRoborazziDebug`. `PreviewGoldensTest` keeps
previews and images in step.

All references at once are recorded by the workflow `Android-App` (start manually with
`screenshots: true` on the branch, never on `main`); the job `screenshots-commit` checks them
in there. This push is made by the `GITHUB_TOKEN`, which starts no workflows: the
mandatory checks of the pull request only run with the next own commit. Manually
started runs (`workflow_dispatch`) do not count for the merge rule of `main`.

The baseline profile (`app/src/release/generated/baselineProfiles/baseline-prof.txt`)
is generated by the module `baselineprofile` on an emulator that Gradle creates:
`./gradlew :app:generateBaselineProfile`. Without a server it only records the start; for the
tabs pass server and access as arguments
(`-Pandroid.testInstrumentationRunnerArguments.server=https://…`, likewise `user`, `password`
and `fingerprint`: the SHA-256 of the root key in hex, if the server has its own CA).
With a server it records the first start with its sign-in, the main tabs, scrolling and searching the gallery, a set's
detail and its build list, the wanted list, the vouchers, the settings and the scanner, and aborts if a step does not reach its screen. `startup-prof.txt` next to it holds only the
cold start with the gallery: it orders the code in the APK, and what the other tabs need would push the start apart.
The generator therefore signs in before it records the start.
The checked-in version is set by hand (start, sign-in, main tabs) until a
run with an emulator replaces it. The workflow
`android-baseline-profile.yml` does this every night: it starts its own test server in the runner (Postgres as a
service, web app from `Web-App/`, Caddy in front with a CA only for `10.0.2.2` from
`.github/scripts/android/test-ca.sh`), creates a throwaway account with a sample collection with `Web-App/scripts/ops/profile-account.js`
– name and password random, only in this run –, records the profile,
stores it as the artefact `baseline-profile` and proposes it as a pull request on the branch
`baseline-profile/<base>`. It needs no secrets or variables in the repository.

The same module holds the macrobenchmarks: cold and warm start (`StartupBenchmark`,
`StartupTimingMetric`) and frame times when scrolling through a gallery of 600 sets with images and
when opening a set's detail (`GalleryScrollBenchmark`, `FrameTimingMetric`), plus cold start (first frame and fully
drawn, `ReportDrawnWhen` in gallery and parts), scrolling, searching and changing the sort order with a large
stock, a single change (`changeOnePart`) and the memory of the loaded list
(`partsListMemory`) (`LargeStockBenchmark`: 20,000 manual parts). The stock is created by `profile-account.js` with
`PROFILE_PARTS=20000` and `PROFILE_SETS=600` only on the throwaway server; no build of the app carries a template for it,
and `profile-server.sh` aborts if the account sees fewer. They share sign-in and device with the
generator (`AppSession.kt`) and run against the build type `benchmarkRelease`, i.e. the
release with profile. The workflow `android-benchmark.yml` measures them weekly, on demand and on
every pull request that changes `core-data*`, `core-model`, `core-network`, `core-offline`, `core-state`, `core-ui`,
`core-ui-inventory`, `feature-*` or `app`, with the same test server. `baselineprofile/benchmark-gate.json` defines what is red: a metric more than 15 %
above the median of the last three green runs on `main` (history in the Actions cache, a pull request
only reads it). A small fixed margin always applies, because frame overruns lie around zero, where a percentage
allows nothing. If the history is empty, committed reference values with a wider tolerance (50 %) stand in, and
every metric has an absolute limit that holds either way. A metric with neither history nor committed value is compared
with its limit alone, and the run says so as a warning. Added to this is the ratio of cold start with a
large stock to cold start without stock (at most 1.5). Locally: `./gradlew :baselineprofile:pixel6Api34ProfileBenchmarkReleaseAndroidTest
-Pandroid.testInstrumentationRunnerArguments.androidx.benchmark.enabledRules=Macrobenchmark`.

**Why parts and minifigures load without Paging 3.** Both lists come entirely from the store,
and only the visible rows are drawn (`LazyColumn`/`LazyVerticalGrid` with key and
content type). Paging 3 from Room was examined and rejected:

- The order must equal that of the server and the PDF (German ICU collation, `PartsOrder.kt`).
  SQLCipher has no ICU collation; an `ORDER BY` in Room would sort umlauts differently from the web app.
- The parts list groups by colour with headers and mixes parts from sets with own parts;
  account, storage location and table view come as a whole response from the server (`AccountView`), not as
  pages from Room. Page by page this would mean two sources per list and group boundaries across pages.
- The sort computes a collation key once per text and keeps it (`PartsSorter`) instead of comparing the texts per pair.

Whether this is enough with 20,000 rows is measured by `LargeStockBenchmark` (cold start with the stock in Room and
scrolling through the parts list, a change, memory) against `baselineprofile/benchmark-gate.json`.
A change decodes only its row (`IncrementalList`); the parts list is then sorted anew with the kept keys, and not at
all when only the refresh starts or ends (`LastArranged`). If the memory limit breaks,
paging for the parts list is the next step.

- Every counter-check is in the header of its test: what was broken and which
  test was red. `core-security`, `core-network`, `core-offline`, `core-data-sync`,
  `core-auth`, `core-data` (`data.repository`, `data.session`), `core-data-remote` (`safeCall`),
  `core-data-collection`, `core-data-share`, `core-state` and `core-ui-state` are additionally checked by pitest
  with a threshold (80 % in the last four named).
- ViewModel and interface tests run in ticks: `PathServer.onTick()` answers
  without a network in the calling thread and reads every response against the DTO of the method.

## Two kinds of tests

The difference matters:

**Behaviour tests** execute code. `BrickRepositoryErrorMappingTest` starts
a real HTTP server (MockWebServer) and checks what the repository makes of
a response — 409 with an error body, 500 without, timeout,
connection drop. `ErrorTextsTest` calls the mapping cause → text directly.
Such tests are the valuable ones: they find out whether a rule WORKS.

**Source-reading tests** search for patterns in the code and only find whether a rule
IS IN the code, not whether it works. There is only one left: `NetworkSecurityTest`
(`core-data/src/test`) reads the network security configuration, which no tool
checks. Structure (files, dependencies, bans) is checked by detekt, Lint and
`moduleEdgesCheck`. Compose screens, navigation and DataStore run with Robolectric and
the Compose test rule on the JVM and get behaviour tests.

Rule of thumb: whatever can be called gets a behaviour test. The question is worth
asking even where it seems hard: what is hard to test is
usually not too complicated, just entangled with something it does not
need. `errorTextId()` and the area source of the `OfflineStore` are
both examples of this.

## Dependencies and supply chain

`.github/dependabot.yml` applies to Gradle, the npm packages of the web app, the
Docker images (digests) and the GitHub Actions (commit SHAs). Dependabot creates
grouped pull requests for small jumps early on Mondays and single ones for large ones,
new versions at the earliest three days after release. `graphics-path` does not rise
automatically, `datastore-preferences` comes as a PR of its own: whether the libraries
are 16 KB aligned is measured by the CI on the finished APK (see INVARIANTS.md). The
reasoning is a comment on the rule.

### Gradle wrapper

Four files belong together and must all be in the repository — without them
the project cannot be built on a fresh machine. `.gitignore`
therefore explicitly exempts them from the `build/` rules:

```
gradlew                              start script (Linux/macOS, must be executable)
gradlew.bat                          start script (Windows)
gradle/wrapper/gradle-wrapper.jar    downloads and starts the distribution
gradle/wrapper/gradle-wrapper.properties   which version, and its hash
```

`gradle-wrapper.jar` is executed at **every** build. A planted
version would be arbitrary code on every developer machine and in the CI —
`gradle/actions/setup-gradle` checks the file in every Gradle job of
`.github/workflows/android.yml` against the checksums published by Gradle.

`.gitattributes` pins the line endings of the two start scripts: `gradlew`
to LF, `gradlew.bat` to CRLF. Without this a Windows checkout with
`core.autocrlf=true` turns `gradlew` into a file that no shell starts any more.

#### Checksum of the distribution

`gradle-wrapper.properties` contains a `distributionSha256Sum`. With it the
downloaded Gradle distribution is checked against an expected hash instead of
being unpacked blindly — for an app that holds a long-lived bearer token,
this is the cheapest protection there is.

The value entered comes from Gradle's publication and applies only to the
version in `distributionUrl` of the same file. Whether it is the official checksum
is measured by `tools/gradle-wrapper-check.py` in every CI job before Gradle starts.

**When raising the Gradle version the line must move along**, otherwise the
next build aborts with “Verification of Gradle distribution failed”. The new
checksum cannot be guessed, it must come from the source — either from
<https://gradle.org/release-checksums/> or:

```bash
curl -sS https://services.gradle.org/distributions/gradle-<version>-bin.zip.sha256
```

The easiest way is to let the wrapper do it itself; then version and hash
match automatically:

```bash
./gradlew wrapper --gradle-version <version> --gradle-distribution-sha256-sum <hash>
```

Then `./gradlew --version` — if it fails, the line is wrong.

#### Checksums of the dependencies

`gradle/verification-metadata.xml` pins SHA-256 and PGP key of every
dependency. After a version jump, under *Actions → Android-App → Run
workflow* choose the branch and tick `checksums`. The run creates a
branch `checksums/<run>` and a pull request; its text lists new
components, changed checksums and newly trusted keys — those with a
group regex first, since they apply to every future package of the group.
Gradle itself merges such regexes. A list of individual groups instead of
the regex missed plugin markers (e.g. `com.android.library`) that were trusted only via
the regex; therefore it stays with the regex, and the checksum
of every artefact applies in addition.
For this, switch on *Settings → Actions → General → Allow GitHub Actions to create
and approve pull requests* once; otherwise only the branch remains, and the
pull request is opened by hand. The CI of the branch does not start by itself
(close and reopen the pull request).

### What should NOT be updated automatically

These jumps are rewrites and must be built and tried out one by one:

- **Navigation 2 → 3**: a different navigation model, affects all four
  sub-graphs.
- **AGP 9.5**: with 9.5.0 the release APK lacked texts that reachable code
  uses; AGP stays on 9.4.1 until this is resolved (reasoning in the
  version catalogue at `agp`).

The versions are in `gradle/libs.versions.toml`; which newer version
exists is reported by the CI step “Sind die Abhängigkeiten auf der neuesten Fassung?” (are the dependencies at the newest version?)
(`tools/versions-check.py`).
