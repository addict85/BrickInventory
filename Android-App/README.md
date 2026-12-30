# BrickInventory Manager Android App

*[Deutsch](README.de.md) · English*

Kotlin + Jetpack Compose app for the BrickInventory Manager server.

## Requirements
- **JDK 17** (JDK 21 works as well) — `java -version` must report 17 or
  higher
- **Android SDK** with platform **37** (`compileSdk = targetSdk = 37`,
  `minSdk = 30`, see `build-logic/…/Sdk.kt`); AGP fetches the matching build tools
  itself at the first build, as soon as the SDK licences are accepted
- Android Studio in a version that understands the AGP version from `gradle/libs.versions.toml`
  (`agp`) — only needed when
  working in the IDE; on the command line JDK and SDK are enough
- Gradle does **not** have to be installed: the supplied wrapper fetches
  the Gradle version from `gradle/wrapper/gradle-wrapper.properties` itself
- A BrickInventory Manager server is running and reachable

## Opening in Android Studio
1. Open Android Studio
2. "Open" → choose this folder (`Android-App/`)
3. Wait until the Gradle sync has finished
4. Run the app (▶)

## Building on the command line

All commands run **in this folder** (`Android-App/`) — the root directory
of the repository contains no Gradle project; `Web-App/` lies next to it there.

First Gradle must find the Android SDK. Either via the environment:

```bash
export ANDROID_HOME=$HOME/Android/Sdk      # Linux
# export ANDROID_HOME=$HOME/Library/Android/sdk   # macOS
```

… or via a `local.properties` (machine-specific, therefore listed in
`.gitignore`):

```bash
cp local.properties.example local.properties   # then adjust sdk.dir
```

Without Android Studio the SDK can be set up with the
[command-line tools](https://developer.android.com/studio#command-line-tools-only):

```bash
sdkmanager --install "platform-tools" "platforms;android-37"
sdkmanager --licenses
```

Afterwards:

| Command | Result |
| --- | --- |
| `./gradlew testDebugUnitTest :core-model:test` | JVM unit tests of all modules (core-model is pure Kotlin and has `test`), report per module under `*/build/reports/tests/` |
| `./gradlew assembleDebug` | `app/build/outputs/apk/debug/app-debug.apk` — signed with the debug key, installable as a separate package `ch.brickinventoryapp.debug` next to the release app |
| `./gradlew assembleRelease` | `app/build/outputs/apk/release/BrickInventory.apk` — minified; signed only if the key values `BRICK_KEYSTORE_*` are set (see “Release”) |
| `./gradlew lintRelease` | `app/build/reports/lint-results-release.html` |
| `./gradlew resolveLockedClasspaths --write-locks` | renews the `gradle.lockfile` per module after a change to dependencies; without it the build aborts as soon as a version changes |
| `./gradlew detekt` | Kotlin check per module, findings under `*/build/reports/detekt/detekt.txt`; red on every finding |
| `./gradlew ktlintCheck` / `ktlintFormat` | only the ktlint rules (detekt-formatting, settings from `detekt.yml`): check or rewrite; `detekt` checks them anyway |
| `./gradlew assembleRelease -PcomposeCompilerReports=true` | Compose compiler reports and metrics per module under `*/build/compose-compiler/` (stable classes, skippable composables); what counts as stable without being compiled here is in `config/compose-stability.conf` |
| `./gradlew installDebug` | builds and installs on the connected device (`adb devices`) |
| `./gradlew clean` | deletes the `build/` folders of all modules (not `build-logic/`, which is a separate build) |

On Windows use `gradlew.bat` instead of `./gradlew`.

### The first run takes long

At the first call the wrapper downloads Gradle (~140 MB); afterwards AGP,
Kotlin, KSP and the dependencies pull in another few hundred MB. This happens
once per machine; Gradle stores everything under `~/.gradle/`.

Hosts needed — behind a restrictive proxy these must be reachable:

- `services.gradle.org` (the Gradle distribution)
- `dl.google.com` / `maven.google.com` (AGP, AndroidX, ML Kit, the SDK itself)
- `maven-central.storage-download.googleapis.com` (Google's copy of Maven Central: Kotlin, Retrofit, OkHttp,
  Coil, Hilt; `settings.gradle.kts` asks it first, and the Robolectric tests also load their Android from there)
- `repo.maven.apache.org` (Maven Central itself, only for what the copy lacks)
- `plugins.gradle.org` (plugin resolution)

## First start
1. In the web app, create the QR code for the Android app under settings
   and scan it in the app — or enter the server's https address by hand,
   e.g. `https://brick.fritz.box`.
2. When entering it by hand: confirm the fingerprint, then sign in with
   user name and password.

## Features
- **Setup** – QR code from the web app (menu under the user name → Android app), pinned certificate, app lock
- **Collection** – show, search, add and delete sets, parts and minifigures; barcode and text recognition
- **Offline** – stock encrypted on the device, changes in the outbox, sent later when online
- **Wanted list and price alerts** – wanted sets with market price, notification at the target price
- **Catalogue and instructions** – look up sets, building instructions as PDF
- **Parts list** – which parts are still missing for a set; opened from the set detail they are saved with the set, and exported as BrickLink XML
- **Finances** – portfolio value with BrickLink or Brick Owl prices, purchase prices, vouchers
- **Shares** – share your own collection for viewing and open shared collections
- **Account** – password, second factor, passkeys (also created on the device), devices, household; widget with the collection value
- **Import and export** – read CSV files, save the whole collection as ZIP

The interface is available in German, English, French and Italian.

## API
The app communicates exclusively via `/api/v2/` with bearer token authentication.
Signed-in devices are managed in the web app under Account & settings → Devices.

## Notes
- Images are loaded by Coil via the image client; on disk there is only its
  encrypted HTTP cache and the preview store.

## Release

The app is distributed **via Google Play** and as a **free version** without Google services: a
tag `android-v…` on `main` builds the app bundle, the CI signs it with the upload key and
delivers it to Play; Play signs with the app signing key. From the same commit,
`-Pdistribution=foss` (build-logic, `Distribution.kt`: ZXing instead of ML Kit, no passkey provider
from Play, own `gradle-foss.lockfile`) produces the APK attached to the GitHub release, signed with its own
key ([../docs/RELEASING.md](../docs/RELEASING.md),
[../docs/REPRODUCIBLE-BUILDS.md](../docs/REPRODUCIBLE-BUILDS.md)). Locally
`assembleRelease` signs with your own values (`BRICK_KEYSTORE_PATH`, `BRICK_KEYSTORE_PASSWORD`,
`BRICK_KEY_ALIAS`, `BRICK_KEY_PASSWORD`) — only for your own devices, not as a second distribution channel.
Everything else: [../docs/ANDROID-RELEASE.md](../docs/ANDROID-RELEASE.md).

## Further reading

- [../docs/ANDROID-RELEASE.md](../docs/ANDROID-RELEASE.md) — release via Google Play, upload key, certificate, tag, settings in GitHub and Play; signing locally
- [docs/CI.md](docs/CI.md) — continuous integration, test kinds, dependencies and supply chain
- [docs/SECURITY.md](docs/SECURITY.md) — privacy, network, data on the device, tamper protection
- [docs/MODULES.md](docs/MODULES.md) — modules and their boundaries
- [docs/TALKBACK-CHECKLIST.md](docs/TALKBACK-CHECKLIST.md) — walk-through with TalkBack on a device: main flows, expected announcements, results table
- [INVARIANTS.md](INVARIANTS.md) — rules that tests pin down
- [docs/outbox.md](docs/outbox.md) — offline outbox: order, conflicts, idempotency
