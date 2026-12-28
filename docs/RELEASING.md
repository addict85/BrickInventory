# Releases

*[Deutsch](RELEASING.de.md) · English*

How the maintainer publishes a version: the web app as Docker images following
[Semantic Versioning](https://semver.org/), the Android app through Google Play and as a free
APK without Google services, and how F-Droid joins in. None of this happens by itself: only the
maintainer sets a tag.

| What | Tag | Result |
| --- | --- | --- |
| Web app | `vX.Y.Z` | Images `X.Y.Z`, `X.Y`, `latest`; GitHub release with the CHANGELOG section |
| Android app | `android-v…` | Bundle in Google Play; GitHub release, with `BrickInventory-foss-<version>.apk` if the free version is set up |

A build of `main` still publishes `edge` and `sha-<commit>`; from now on `latest` means
“newest release” (`Web-App/docs/ops/UPGRADE.md`, “`latest` is the newest release”). GitHub’s “Latest”
badge follows it: only the newest web app release carries it, never an Android release.

## Rhythm and pre-releases

A guideline, not a promise to anyone:

- **Collect changes.** At most one minor release every two weeks; what is merged waits under `[Unreleased]`. A patch
  release at once only for a security problem, data loss or an app that no longer starts or signs in.
- **Try it first.** The image `edge` is the newest `main`. Run it for a few days on a server of your own with a copy
  of real data before you set the tag; that is the pre-release. The gate accepts only `vX.Y.Z`: tags such as
  `v2.3.0-rc.1` are refused.
- **Server before app.** Release the Android app when the server version it needs is out.

## One-time setup

1. **Tag ruleset also for `v*`.** *Settings → Rules → Rulesets* → the ruleset of the tags
   (`docs/ANDROID-RELEASE.md`, step 2) additionally gets the pattern `v*`, with *Restrict
   creations*, *Restrict updates* and *Restrict deletions*. Without it the release aborts
   (“No active tag ruleset … matches vX.Y.Z”): only the owner may set a tag, and it is
   never moved.
2. **The environment `docker-hub` stays on `main`.** Do not add a rule for tags: the
   tag push only triggers a run on `main` (`release-dispatch`), and only that run gets the
   Docker Hub credentials.
3. **Key of the free Android version** (optional; once, locally, never in the repository). Without any of the
   values below a release goes through Google Play only and the free version is skipped; with only some of them
   set the run fails:

   ```sh
   keytool -genkeypair -keystore foss.jks -alias foss -keyalg RSA -keysize 4096 -validity 10000 \
     -dname "CN=BrickInventory foss"
   keytool -list -v -keystore foss.jks -alias foss | grep SHA256   # note the fingerprint
   base64 -w0 foss.jks                                             # for the secret
   ```

   In the environment `release` as *Environment secrets*: `FOSS_KEYSTORE_BASE64`,
   `FOSS_KEYSTORE_PASSWORD`, `FOSS_KEY_ALIAS`, `FOSS_KEY_PASSWORD`. As a *variable*
   `ANDROID_FOSS_CERT_SHA256`: the SHA-256 fingerprint (with or without colons). Without the variable
   the keystore signs nothing and the run fails. Keep the keystore safe: whoever loses it can no longer deliver
   updates to the free version (Android only accepts the same key).
4. **Server for passkeys of the free version:** operators whose users use the free version
   also add its fingerprint to `PASSKEY_ANDROID_CERTIFICATES`
   (`Web-App/.env.example`), which adds to the published app's built-in ones; the same list also binds the device key of the step check.

## Web app: publishing a version

1. **Write the section.** In `Web-App/CHANGELOG.md`, `## [Unreleased]` becomes
   `## [X.Y.Z] - YYYY-MM-DD`; above it a new, empty `## [Unreleased]`. Add the links at the bottom:
   `[Unreleased]: …/compare/vX.Y.Z...HEAD` and `[X.Y.Z]: …/compare/vPREVIOUS...vX.Y.Z`.
   - **MAJOR**: a step under “Breaking steps per version” (UPGRADE.md) or a removed
     fallback from `compat.json`. **MINOR**: new feature, new setting. **PATCH**: fixes only.
2. **Set the version:** `cd Web-App && npm version X.Y.Z --no-git-tag-version` (changes
   `package.json` and `package-lock.json`). `npm run lint` reports when `compat.json` wants to end a
   fallback with this version.
3. **Pull request** with both, merge into `main`. Wait until `CI` and then `Web-App`
   (`docker-publish.yml`) are green for this commit: a release builds nothing, it releases the already
   built, checked and signed image.
4. **Set the tag** on the merge commit, signed if you have a signing key (`-s`; without one `git tag -a`). The
   release does not depend on it: it trusts the tag ruleset and the signature of the image. The tags up to
   `v2.2.0` are unsigned.

   ```sh
   git fetch origin && git tag -s vX.Y.Z -m "BrickInventory X.Y.Z" origin/main
   git push origin vX.Y.Z
   ```

5. **What happens then** (*Actions → Web-App*): the tag's run only starts a run on
   `main` with `release=vX.Y.Z`. That run checks (`release-gate.sh`): form `vX.Y.Z`, tag (not a branch) on
   a commit of `main` with green CI, `package.json` and CHANGELOG name the version, tags
   are protected. Then `promote` looks for the signed image of the last commit under `Web-App/`,
   checks its signature (identity `docker-publish.yml@refs/heads/main`) and sets `X.Y.Z`, `X.Y`
   and `latest` on exactly this digest. An older patch release (e.g. `1.1.5` after `1.2.0`)
   sets only `1.1.5` and `1.1`, never `latest`. Finally `github-release` creates the release with the
   CHANGELOG section and the digests.
6. **Check:** `BRICK_TAG=X.Y.Z sh scripts/ops/check-image.sh` on a test machine; the release
   under *Releases* names the same digests.

If step 5 fails, the reason is in the run. The tag stays; after the fix on `main`,
*Actions → Web-App → Run workflow* (branch `main`, `release` = `vX.Y.Z`) starts the release again,
as long as the fix does not have to move the tag. If it does, the next patch version applies.

**About 1.0.0:** version 1.0.0 (17 Dec 2026) has no tag. Whoever wants to mark it afterwards
sets `v1.0.0` on the commit of `main` on which `package.json` names 1.0.0 (`git log -S'"version":
"1.0.0"' -- Web-App/package.json`); the image for it must then still exist. Otherwise the first
marked version is the next one.

## Android: Google Play and free version

The free version only appears once its key is stored (setup, step 3).

The flow via `android-v…` stays as in `docs/ANDROID-RELEASE.md`. New: `android-release.yml` builds
the free version from the same commit (`-Pdistribution=foss`, job `foss-build`, without secrets and
without a cache), signs it with its own key (`foss-sign`, only `.github/scripts/foss`),
attests it (`android-foss-attestation.yml`) and attaches it as the only file to the release.
Check:

```sh
gh attestation verify BrickInventory-foss-<version>.apk --repo addict85/BrickInventory \
  --signer-workflow addict85/BrickInventory/.github/workflows/android-foss-attestation.yml
apksigner verify --print-certs BrickInventory-foss-<version>.apk   # = ANDROID_FOSS_CERT_SHA256
```

After a change to dependencies: *Actions → Android-App → Run workflow* with `checksums`. The
run writes `verification-metadata.xml`, the lock files of both versions (`gradle.lockfile`,
`app/gradle-foss.lockfile`) and the license reports
(`app/src/{play,foss}/assets/third_party_licenses.json`) and proposes them as a pull request. By
hand: `./gradlew :app:licenseReport` and `./gradlew -Pdistribution=foss :app:licenseReport`.

## F-Droid

F-Droid builds from the sources itself and publishes our signed APK if its build yields the same
bytes (`docs/REPRODUCIBLE-BUILDS.md`). Inclusion, once:

1. Publish a version with a free version (above) and start *Actions → Reproducible builds → Run
   workflow* with the tag: the run must be green.
2. Fork <https://gitlab.com/fdroid/fdroiddata>; copy `Android-App/fdroid/ch.brickinventoryapp.yml`
   to `metadata/` and fill it in: `VERSION` and `versionCode` from
   `output-metadata.json` of the release, `AllowedAPKSigningKeys` = `ANDROID_FOSS_CERT_SHA256` in lower
   case without colons.
3. Check locally: `fdroid lint ch.brickinventoryapp && fdroid build -v -l ch.brickinventoryapp`.
4. Merge request at fdroiddata, with a reference to this document.

Still open: F-Droid cannot read `versionName` and `versionCode` itself (they come from Git,
`AppRelease.kt`), hence `UpdateCheckMode: None`; every new version needs an entry under
`Builds` (or later a file with both values in the repository). Screenshots are only under
`Android-App/playstore/`; for F-Droid they belong in
`Android-App/fastlane/metadata/android/<language>/images/phoneScreenshots/`.
