# Contributor quickstart

From a fresh clone to a first green test in under 15 minutes (most of it is downloads). After that,
read [CONTRIBUTING-RULES.md](CONTRIBUTING-RULES.md) once and [CODEBASE-MAP.md](CODEBASE-MAP.md)
when you need to find something.

## Web app (server and browser UI)

### You need

| Tool | Version | Why |
| --- | --- | --- |
| Node.js | the major in `Web-App/.nvmrc` (26) | build and tests; `nvm install` reads the file |
| Docker with Compose | any current | the test database |
| `psql` (PostgreSQL client) | 18 | the suite creates its database roles with `postgres/app-role.sh` |
| Chrome or Chromium | optional | browser tests; without it set `SKIP_BROWSER=1` |

`psql` on Debian/Ubuntu: `postgresql-client-18` from the PostgreSQL apt repository
(`.github/scripts/pg-client.sh` shows the steps CI uses); on macOS `brew install libpq`.

### Five commands

```bash
git clone --depth 1 https://github.com/addict85/BrickInventory.git   # the full history is over 500 MB
cd BrickInventory/Web-App
npm ci --ignore-scripts && npm rebuild esbuild

# PostgreSQL 18 on 127.0.0.1:5432 with the superuser the tests expect (same as CI)
docker compose -f compose.test-db.yaml up -d --wait

export TEST_DATABASE_URL=postgres://tester:tester@127.0.0.1:5432/cattest REQUIRE_DB=1
node scripts/test-run.js test/db/transaction-rollback-db.test.js
```

The runner builds `dist/` once, creates a template database `cattest_template` with all
migrations and the production roles, and gives each test file its own copy. `REQUIRE_DB=1` makes
a missing database an error instead of a silent skip: without it a green run proves nothing.

A test without database, as a sanity check before Docker is up:

```bash
node scripts/test-run.js test/contract/input-rules.test.js
```

### Next steps

```bash
node scripts/test-run.js test/collection          # one area
npm run lint && npm run deps && npm run typecheck  # the static checks CI runs
docker compose -f compose.test-db.yaml down       # throw the test database away (it lives in tmpfs)
```

Try the app with sample data: `DEMO_DATABASE_URL=postgres://tester:tester@127.0.0.1:5432/postgres npm run demo`
(accounts and passwords are printed on the console, see `docs/REVIEW-GUIDE.md`).

Troubleshooting:

- `app-role.sh … psql: not found`: install the PostgreSQL 18 client (above).
- Port 5432 in use: stop the local PostgreSQL or change the port in `compose.test-db.yaml` and the URL.
- Browser tests red with "no Chrome": set `CHROME_BIN`, or `SKIP_BROWSER=1` for a run without them.

## Android app

### You need

- JDK 21 (CI uses Temurin 21; 17 also builds).
- Android SDK with platform 37: `ANDROID_HOME` set, or `sdk.dir` in `Android-App/local.properties`
  (template: `local.properties.example`), licences accepted (`sdkmanager --licenses`).
- No Gradle installation: the wrapper fetches the pinned version.

### One unit test

```bash
cd BrickInventory/Android-App
./gradlew :core-model:test --tests 'ch.brickinventoryapp.model.MoneyTest'
```

`core-model` is plain Kotlin, so this runs without an emulator and without Robolectric. The first
run downloads Gradle and the dependencies (checked against `gradle/verification-metadata.xml`).

Next: a Robolectric test of a screen, e.g.
`./gradlew :feature-account:testDebugUnitTest --tests '*SettingsGroupsTest'`, and before a pull request
the full line from [CONTRIBUTING-RULES.md](CONTRIBUTING-RULES.md#before-you-push).

## Your first pull request

1. Fork, branch, change, and add a test that runs the code. Break the code once, see the test red, and
   say so in the test's header (the counter-check).
2. Run the checks for the app you touched, not everything; CI does the rest.
3. Commit with `git commit -s` (sign-off, checked by the `DCO` workflow), message in English.
4. Open the pull request. A maintainer adds what is missing: counter-check patches, translations, the
   German copy of a doc page.
