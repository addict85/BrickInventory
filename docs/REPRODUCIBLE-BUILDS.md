# Reproducible builds

*[Deutsch](REPRODUCIBLE-BUILDS.de.md) · English*

Whoever trusts the sources should be able to check that a published artifact comes from exactly these sources,
without trusting the CI. This document says what is set up for that, how to check it yourself
and what is not (yet) reproducible. It is checked by
`.github/workflows/reproducible.yml` (weekly and by hand).

## Android: free version (`foss`)

**Goal:** the unsigned `app-release-unsigned.apk` of a tag `android-v…` is byte for byte
the same, whoever builds it; the published `BrickInventory-foss-<version>.apk` differs
from it only by the signature. This is also the condition under which F-Droid publishes our APK
(`docs/RELEASING.md`, “F-Droid”).

**What pins it down:**

- Gradle via the wrapper with the official checksum (`tools/gradle-wrapper-check.py`), every dependency
  with a checksum or signature (`gradle/verification-metadata.xml`) and a fixed version per classpath
  (`*/gradle.lockfile`, for `foss` additionally `app/gradle-foss.lockfile`).
- AGP, R8 and Kotlin from the version catalog; the baseline profile is checked in under
  `app/src/release/generated/`, so it is not measured during the build.
- `versionCode` = 200 000 000 + number of commits, `versionName` from `git describe --match android-v*`
  (`AppRelease.kt`): both need the **full Git history**, otherwise the values differ.
- No time, no path, no user name in the result: the second build in
  `reproducible.yml` checks this with another folder, another Gradle directory, another time zone, another
  locale and another umask.

**Check it yourself** (Linux, JDK 21 Temurin, Android SDK with the `compileSdk` from `Sdk.kt`):

```sh
git clone https://github.com/addict85/BrickInventory.git && cd BrickInventory
git checkout android-v<version>
cd Android-App
./gradlew --no-daemon --no-build-cache -Pdistribution=foss :app:assembleRelease
gh release download android-v<version> --pattern 'BrickInventory-foss-*.apk'
apksigcopier compare BrickInventory-foss-*.apk --unsigned app/build/outputs/apk/release/app-release-unsigned.apk \
  && echo "equal apart from the signature"
```

If there is a difference, `diffoscope <published> <own build>` shows where.

**Honestly open:**

- **No proof over time yet.** `reproducible.yml` compares two builds of the same hour
  on the same runner image. Whether a build months later on another system turns out the same is shown only by
  the comparison against a release (input `tag`) or by F-Droid's own build.
- **JDK and SDK** belong to the environment: another JDK major or other build tools can change the
  bytes. JDK 21 and the build tools that AGP prescribes are used.
- **`META-INF/version-control-info.textproto`:** AGP writes the commit into the APK. Equal for the same
  commit; a build from a source archive without `.git` differs (and has different version numbers anyway).

## Android: Play version

Not reproducibly checkable and not a goal: Google Play re-signs the bundle and builds its own APKs per
device from it. What can be proven is the origin of the delivered bundle
(`android-attestation.yml`, `docs/ANDROID-RELEASE.md`).

## Web app: Docker images

**What pins it down** (`docker-publish.yml`):

- Base images by digest (`release-guard.js` checks this), Node packages via `npm ci` from
  `package-lock.json` with integrity checksums, without install scripts except esbuild.
- `SOURCE_DATE_EPOCH` = time of the commit, `rewrite-timestamp=true`: file and image times follow the
  commit instead of the clock; `dist/version.json` carries the same time (`scripts/version.js`).
- Built without a cache (`no-cache: true`).
- What the build tools note about the day and the hour is removed: the log of `apk` and the date
  `adduser` writes into `/etc/shadow`.

**Check it yourself** (the manifest of one platform, without attestations):

```sh
git checkout <commit> && export SOURCE_DATE_EPOCH=$(git log -1 --format=%ct)
docker buildx build --no-cache --platform linux/amd64 --provenance=false --sbom=false \
  --build-arg APP_VERSION=sha-$(git rev-parse --short=7 HEAD) \
  --output type=oci,dest=image.tar,rewrite-timestamp=true --metadata-file meta.json -f Web-App/Dockerfile Web-App
jq -r '."containerimage.digest"' meta.json
docker buildx imagetools inspect addict85/brickinventory:sha-<commit> --raw | jq '.manifests[] | select(.platform.architecture=="amd64") | .digest'
```

`reproducible.yml` builds exactly like this twice on two fresh builders and compares the digests.

**Honestly open:**

- **Alpine packages:** `apk add` in the runtime image (su-exec, OpenSSL, BusyBox) is only bounded from below
  or pinned to the version of the base; Alpine's package source moves. A rebuild weeks
  later can yield newer packages and thus another digest. The same applies to `libxml2` in the
  PostgreSQL image.
- **Index digest:** the published multi-arch index contains provenance and SBOM, which carry the run ID
  and build time; it is unique per run. What is comparable is the manifest per platform.
- **arm64** is built on its own runner; the CI comparison covers only amd64.
- **Caddy image:** `xcaddy` builds Go modules from the network; it is not included in the comparison.
- **Build argument `APP_VERSION`:** it is in `dist/version.json`; a rebuild must set the same value
  (`sha-<commit>` for builds of `main`).
