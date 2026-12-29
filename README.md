<div align="center">

<img src="docs/screenshots/android-icon.png" width="88" alt="BrickInventory Manager">

# BrickInventory Manager

*[Deutsch](README.de.md) · English*

**Self-hosted management for brick collections** — web interface,
Android app and one shared server.

Record sets, keep track of parts and minifigures, follow market values via
BrickLink, fetch building instructions automatically from Brickset.

[![Android-App](https://github.com/addict85/BrickInventory/actions/workflows/android.yml/badge.svg)](https://github.com/addict85/BrickInventory/actions/workflows/android.yml)
[![Web-App](https://github.com/addict85/BrickInventory/actions/workflows/docker-publish.yml/badge.svg)](https://github.com/addict85/BrickInventory/actions/workflows/docker-publish.yml)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/addict85/BrickInventory/badge)](https://scorecard.dev/viewer/?uri=github.com/addict85/BrickInventory)

</div>

The user interface and the emails are available in German, English, French and Italian.
The screenshots below show the German interface; English ones do not exist yet.

**Made with AI:** most of the code and the docs are written by an AI agent on the maintainer's
instructions. Automated tests and scans check every change; nobody has read every line
([what is checked and what is not](GOVERNANCE.md#ai-generated-code)).

---

## The interface

<img src="docs/screenshots/01-sammlung.png" alt="The collection: sets as tiles with image, condition, purchase date and market price">

*The collection: sets as tiles with image, condition, purchase date, market price and profit / loss;
the switch at the top right also shows parts and minifigures. Search, filter by theme,
account and storage location, sort; add items one by one or via «Import»
(CSV, BrickLink XML).*

<table>
<tr>
<td width="50%"><img src="docs/screenshots/04-finanzen.png" alt="Finances: market value, profit / loss and history of the collection with a table"></td>
<td width="50%"><img src="docs/screenshots/05-set-detail.png" alt="Set detail with purchase price, market price, price alert and storage location"></td>
</tr>
<tr>
<td><b>Finances</b> — market value from BrickLink or Brick Owl prices, profit or loss,
history by week, month, year; purchase price against market value per set, part and
minifigure.</td>
<td><b>Set detail</b> — quantity, storage location, purchase prices per acquisition,
market price with history, price alert and the instructions.</td>
</tr>
<tr>
<td><img src="docs/screenshots/02-teile.png" alt="Parts grouped by colour, with condition and market price"></td>
<td><img src="docs/screenshots/03-minifiguren.png" alt="Minifigures, recorded manually and from sets"></td>
</tr>
<tr>
<td><b>Parts</b> — recorded one by one or taken over from sets, with colour,
condition, market price and storage location.</td>
<td><b>Minifigures</b> — recorded manually or derived from the sets in the
collection.</td>
</tr>
</table>

> All pictures show a demo account with invented sets, drawn images and invented amounts.
> `npm run screenshots` produces the set detail (05); 01–04 were taken by hand. The app images
> (`docs/screenshots/android/`, light, dark and 200 % font size) are produced by
> `DocsPhotoTest` with `-Pdocsphotos=true`.

---

## What's inside

| | |
| --- | --- |
| **Collection** | Sets, parts and minifigures — one by one, via CSV, via BrickLink XML or via barcode in the app; storage locations, condition new/used, several acquisitions each with its own purchase price |
| **Finances** | Portfolio value from BrickLink or Brick Owl prices, purchase price against market value, history, price alerts, vouchers |
| **Wanted list** | Sets and parts you are looking for, import of the BrickLink wanted list |
| **Catalogue** | Set search via Rebrickable, with a year slider |
| **Parts list** | All parts of a set, comparison with your own stock, PDF export (under «More»); opened from a set's detail it keeps what this set lacks and creates the BrickLink wanted list from it |
| **Instructions** | Fetched automatically (Brickset and further sources), own PDFs and images can be uploaded |
| **Household** | Link accounts: a parent account sees and edits the collections of its directly linked children; a child can have several parent accounts (e.g. both parents) |
| **Trash** | Deleted items stay restorable for 30 days |
| **Security** | Second factor (TOTP) with recovery codes, sign-in lock per account with growing wait time, sessions with a fixed maximum lifetime, app tokens that expire; administrator actions on other accounts only with one's own password and logged |
| **Setup** | Wizard on first start; administration with monitoring of background runs and a log |
| **Appearance** | Five designs, light and dark, for phone and desktop |
| **Multilingual** | German, English, French and Italian (web app, Android app and emails), currency freely selectable |

---

## Try it

A demo with sample data, only on your own computer, with one command. No own
certificate authority, no cosign, no secrets:

```bash
git clone --depth 1 https://github.com/addict85/BrickInventory.git   # the full history is over 500 MB
cd BrickInventory/Web-App
docker compose -f compose.demo.yaml up
```

After the first build (a few minutes) it is available at <http://localhost:3000>; accounts and
passwords (`demo`, `leer`, `admin` with TOTP) are at the end of the log. `Ctrl+C` ends
it, and the data is gone afterwards.

> **For viewing only.** The demo runs without TLS and in development mode (session cookie without
> `Secure`, fixed database password, known demo passwords) and listens only on `127.0.0.1`.
> For real operation, follow the quick start below with `compose.yaml`.

---

## Quick start

The easiest way is Docker with Compose. PostgreSQL and Caddy (HTTPS) come
along; the app itself publishes no port. System requirements (RAM, disk, CPU,
platforms): [`Web-App/docs/ops/REQUIREMENTS.md`](Web-App/docs/ops/REQUIREMENTS.md).
Everything happens in the folder `Web-App/`:

```bash
# the newest number under https://github.com/addict85/BrickInventory/releases (v…, not android-v…)
git clone --depth 1 --branch v2.2.0 https://github.com/addict85/BrickInventory.git
cd BrickInventory/Web-App
cp .env.example .env
echo BRICK_HOST=nas.example.lan >> .env   # name or IP address of the server
echo UPSTREAM_PROXY=none >> .env   # or the address of a proxy in front (README, “Proxy in front of Caddy”)
sh scripts/ops/setup-secrets.sh      # session secret and DB passwords into ./secrets/
sudo sh scripts/ops/setup-ca.sh          # own CA that is valid only for BRICK_HOST
sh scripts/ops/check-image.sh               # verify signature, image as digest in .env, pull
docker compose up -d
docker compose logs migration | grep "First administrator account"   # names the file with the start password
```

→ `https://<BRICK_HOST>` (port 80 redirects). The root certificate of your own
CA is at `https://<BRICK_HOST>/ca.crt` (confirm the warning once); before installing it on a
device, compare the fingerprint that `scripts/ops/setup-ca.sh` prints.

- **API keys, right after the first sign-in:** without them the catalogue, set names, images and market
  prices stay empty. The wizard asks for them: **Rebrickable** (needed:
  catalogue, sets, parts, images), **BrickLink** or **Brick Owl** (market prices) and **Brickset** (instructions, barcodes).
  Where to get them: [`Web-App/README.md`](Web-App/README.md#setting-up-api-keys).
- **Public name instead of your own CA:** `BRICK_TLS=acme` (and optionally
  `ACME_EMAIL`) in `.env`; `scripts/ops/setup-ca.sh` is not needed, the certificate
  comes from Let's Encrypt.
- **Secrets** are not in `.env` but stored as files in
  `./secrets/` and reach the containers as Docker secrets.
- **The image** is pulled by compose only as a digest from `BRICK_IMAGE`;
  `scripts/ops/check-image.sh` writes it there after the signature check has passed (with
  cosign if it is installed, otherwise with its container image).
- **Build it yourself** instead of pulling: put `BRICK_IMAGE=brickinventory:lokal`,
  `CADDY_IMAGE=brickinventory-caddy:lokal` and `POSTGRES_IMAGE=brickinventory-postgres:lokal` in `.env`,
  then `docker compose up -d --build`.
- **Update:** the repository files and the images belong together, so fetch both. Read
  [`UPGRADE.md`](Web-App/docs/ops/UPGRADE.md) first, then in `Web-App/`:

  ```bash
  git fetch --depth 1 origin tag vX.Y.Z && git checkout vX.Y.Z   # the newest release
  sh scripts/ops/check-image.sh && docker compose up -d
  ```
- **Remove it again:** [`Web-App/docs/ops/UNINSTALL.md`](Web-App/docs/ops/UNINSTALL.md).

The start password of the account `admin` is in `keys/start-password/admin.txt` (readable only by the
service, outside the backup of `data/`; the log of the first start names the file) and must be changed
at the first sign-in; the file disappears afterwards. Details, backup and
all variables: [`Web-App/README.md`](Web-App/README.md).

### On the Raspberry Pi

The image is published as a multi-arch manifest; `docker` picks the
matching architecture by itself:

| Platform | covers |
| --- | --- |
| `linux/amd64` | PC, server, NAS, any x86 cloud |
| `linux/arm64` | Raspberry Pi 3/4/5 and Zero 2 W (**64-bit system**), Apple Silicon, ARM servers |

`docker` fetches the matching variant. 32-bit (`armv7`) is not
supported: there is no `sharp` for Alpine (musl) on armv7, and image
processing would silently fall back to the slow fallback.

Every published image is signed with [cosign](https://docs.sigstore.dev/)
(keyless, from the workflow `docker-publish.yml` on `main`).
`scripts/ops/check-image.sh` verifies this before every update; by hand:

```bash
cosign verify addict85/brickinventory:latest \
  --certificate-identity https://github.com/addict85/BrickInventory/.github/workflows/docker-publish.yml@refs/heads/main \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
```

The same holds for the Caddy image `addict85/brickinventory-caddy` (same
identity, same issuer).

The images also carry a provenance attestation (SLSA provenance: which
workflow, which commit) and a bill of materials (SBOM; npm packages as CycloneDX,
plus the packages of the base image; for Caddy, Trivy reads the bill of materials from the
image). Verify with the GitHub CLI (for Caddy `brickinventory-caddy`):

```bash
gh attestation verify oci://docker.io/addict85/brickinventory:latest -R addict85/BrickInventory
gh attestation verify oci://docker.io/addict85/brickinventory:latest -R addict85/BrickInventory \
  --predicate-type https://cyclonedx.org/bom
```

---

## The Android app

<img src="docs/screenshots/android-icon.png" width="64" align="left" alt="App icon">

Kotlin and Jetpack Compose, `minSdk 30` (Android 11), `compileSdk`/`targetSdk` 37.
Talks exclusively via `/api/v2/` with a bearer token — device
management (browsers and apps) is in the web interface under *Account & settings → Devices*.
Optionally sign in via the QR code under *More → Android app*.

<br clear="left">

Barcode and text recognition for recording on the go, collection, parts list,
wanted list, catalogue, finances, instructions as PDF and management of the
second factor.

**Connecting to the server:** preferably via HTTPS. A self-issued
certificate works as soon as your own certificate authority is installed on the phone
(*Settings → Security → Encryption & credentials → Install a certificate*);
the app trusts such certificates only for your own server, not for its updates. Without HTTPS
the app does not connect: it refuses plain text (`http://`), even in the
home network.

<p>
<img src="Android-App/playstore/de-CH/phone/1-collection.png" width="240" alt="Collection in the app">
<img src="Android-App/playstore/de-CH/phone/6-set-detail-dark.png" width="240" alt="Set detail in the dark design">
</p>

The images are produced in the Robolectric tests (`PlayStorePhotoTest`); more are under
[`Android-App/playstore/`](Android-App/playstore/).

### Installing

The way today is Google Play. A free version without Google services is **planned**: the code builds it, but no
signed APK has been published yet, and it is not on F-Droid.

| | Google Play | Free version (planned; build it yourself today) |
| --- | --- | --- |
| Source | <https://play.google.com/store/apps/details?id=ch.brickinventoryapp> | `./gradlew -Pdistribution=foss assembleRelease` (below); a signed APK and F-Droid are open ([`docs/RELEASING.md`](docs/RELEASING.md)) |
| Updates | via Play | rebuild it |
| Barcode scan | ML Kit (Google Play services) | ZXing |
| Reading the set number as text | yes | no |
| Passkeys | from Android 11 | from Android 14 (system provider) |

The two carry different keys: Android does not accept one as an update of the other. Whoever
switches uninstalls, installs the other and signs in again; the collection lives on the
server and stays. How the free version is built and compared:
[`docs/REPRODUCIBLE-BUILDS.md`](docs/REPRODUCIBLE-BUILDS.md).

Build it yourself:

```bash
cd Android-App
./gradlew assembleRelease                          # Play version → app/build/outputs/apk/release/
./gradlew -Pdistribution=foss assembleRelease      # free version, without Google libraries
```

Every tag `android-v…` on `main` signs the app bundle with the upload key and
delivers it to Play. Once the key of the free version is set up, the same run will also sign that version
and attach it to the release
([Android release](https://github.com/addict85/BrickInventory/actions/workflows/android-release.yml),
[`docs/ANDROID-RELEASE.md`](docs/ANDROID-RELEASE.md)).

Until 17 Dec 2026 every release carried an APK with the former own key; the links
`…/releases/latest/download/BrickInventory.apk` and `…/apk-neuste/…` no longer deliver a version.
An app installed that way switches to Play (uninstall, reinstall,
sign in again; `docs/ANDROID-RELEASE.md`, “Switch-over of 17 Dec 2026”).

---

## Structure

```
Web-App/       Node.js + TypeScript + Express, PostgreSQL, Docker
Android-App/   Kotlin + Jetpack Compose, Hilt, Retrofit, CameraX + ML Kit (play) or ZXing (foss)
```

| | Web-App | Android-App |
| --- | --- | --- |
| Language | TypeScript | Kotlin |
| Tests | about 900 test files (Node, browser, database) | about 680 test files (JUnit, Robolectric) |
| Runtime | Node 26, PostgreSQL 18 | Android 11+ (API 30) |

The reasoning behind a change is in its commit message (`git log -p`; English
since 23 Dec 2026, German before); what operators do on an update is in
[`Web-App/docs/ops/UPGRADE.md`](Web-App/docs/ops/UPGRADE.md), a short list in
[`Web-App/CHANGELOG.md`](Web-App/CHANGELOG.md), for the app in
[`Android-App/CHANGELOG.md`](Android-App/CHANGELOG.md). The
invariants of the app are in
[`Android-App/INVARIANTS.md`](Android-App/INVARIANTS.md).

The complete database schema is in
[`Web-App/db/schema-snapshot.sql`](Web-App/db/schema-snapshot.sql) — generated from
a fresh database, for reading. A new installation gets its
schema from `db/base.sql` and then the newer `db/migrations/`; after a
migration, rewrite both files with `npm run build && npm run schema:snapshot`
(needs `pg_dump`; the schema test reports an outdated state).

---

## Development

```bash
# Web-App
cd Web-App && npm ci --ignore-scripts && npm rebuild esbuild
npm run build
TEST_DATABASE_URL=postgres://…  REQUIRE_DB=1  npm test

# Android-App
cd Android-App && ./gradlew testDebugUnitTest
```

`REQUIRE_DB=1` is not optional: without the variable the
database suites skip themselves, and the run is green without having checked
half of it.

Detailed guides: [`Web-App/README.md`](Web-App/README.md) ·
[`Android-App/README.md`](Android-App/README.md)

---

## License and contributing

Copyright © 2026 Marco Bigolin and the contributors of BrickInventory.

BrickInventory is licensed under the **GNU Affero General Public License 3.0 or later**
([`LICENSE`](LICENSE), SPDX `AGPL-3.0-or-later`): free to use, modify and
run yourself; whoever passes on a modified version or offers it as a service over a network
discloses its source code under the same license. Bundled fonts and libraries keep
their own licenses (next to them in each case, e.g. `Web-App/public/vendor/*/LICENSE*`).

Contributions from a fork carry a sign-off according to the Developer Certificate of Origin:
[`CONTRIBUTING.md`](CONTRIBUTING.md). Please report security vulnerabilities confidentially:
[`SECURITY.md`](SECURITY.md).

---

## Trademarks and data sources

LEGO® is a trademark of the LEGO Group, which does not sponsor, authorize or endorse this project.
Set, part and price data come from Rebrickable, Brickset, BrickLink and Brick Owl through each operator's own
API keys; BrickInventory is not endorsed or certified by these providers. Terms, attribution and
what the server fetches from lego.com: [`docs/THIRD-PARTY-DATA.md`](docs/THIRD-PARTY-DATA.md).

---

## For reviewers

[`docs/REVIEW-STANDARD.md`](docs/REVIEW-STANDARD.md) says how a review is done and graded and lists the
results so far; [`docs/REVIEW-GUIDE.md`](docs/REVIEW-GUIDE.md) shows where things are. In addition: a
self-assessment against [OWASP ASVS 4.0.3 Level 2](docs/ASVS-L2.md), a protocol for a
[usability test](docs/USABILITY-TEST.md) and the
[TalkBack checklist of the app](Android-App/docs/TALKBACK-CHECKLIST.md).
