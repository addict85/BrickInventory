# Guide for reviewers

*[Deutsch](PRUEFUNG.md) · English*

The shortest path through the repository for a review of architecture, security, usability
and performance. Every statement names its evidence: file and line, test or measurement. Line numbers
refer to the state of 20 Dec 2026; if a line moves, the name given still leads there.

| Topic | In depth |
|---|---|
| Threat model and all measures | [`docs/SECURITY-DESIGN.md`](SECURITY-DESIGN.md), app side [`Android-App/docs/SECURITY.md`](../Android-App/docs/SECURITY.md) |
| Flows (sign-in, pairing, signature, share) | [`docs/security-flows.md`](security-flows.md) |
| Self-assessment OWASP ASVS 4.0.3, Level 2 | [`docs/ASVS-L2.md`](ASVS-L2.md) |
| Usability test (protocol, SUS, evaluation) | [`docs/USABILITY-TEST.md`](USABILITY-TEST.md) |
| Accessibility of the app (TalkBack) | [`Android-App/docs/TALKBACK-CHECKLIST.md`](../Android-App/docs/TALKBACK-CHECKLIST.md) |

## Starting the demo

```bash
cd Web-App
npm ci --ignore-scripts && npm rebuild esbuild && npm run build
docker run -d --name bim-demo-pg -e POSTGRES_PASSWORD=demo -p 5432:5432 postgres:18-alpine
DEMO_DATABASE_URL=postgres://postgres:demo@127.0.0.1:5432/postgres npm run demo
```

[`scripts/ops/demo.js`](../Web-App/scripts/ops/demo.js) creates `brickinventory_demo` afresh, runs
the migrations and starts `dist/server.js` at `http://localhost:3000`. Password of all
accounts: `Demo-Passwort-2026`.

| Account | Content |
|---|---|
| `demo` | 300 invented sets with purchase price, storage location and one year of price history |
| `leer` | empty states |
| `admin` | administrator with a second factor; the TOTP secret and a recovery code are printed on the console |

The script refuses `NODE_ENV=production`; Ctrl+C deletes the database (`--keep` keeps it).
The demo requires the second factor only from the administrator (`REQUIRE_SECOND_FACTOR=admins`; in production
`all` applies).

## Architecture in brief

- **Web app:** Node 26, Express 5, TypeScript strict, PostgreSQL 18. One image, two processes:
  `app` (`ROLE=web`, HTTP) and `jobs` (`ROLE=jobs`, job table with `FOR UPDATE SKIP LOCKED`),
  Caddy in front for TLS ([`compose.yaml`](../Web-App/compose.yaml)). Layers and areas:
  [`Web-App/docs/architecture.md`](../Web-App/docs/architecture.md); the import rules are checked by
  dependency-cruiser ([`.dependency-cruiser.cjs`](../Web-App/.dependency-cruiser.cjs)).
- **Contract first:** Zod schemas in `Web-App/src/contract` generate
  [`openapi-v2.json`](../Web-App/docs/openapi-v2.json), and from it the Kotlin types of the app
  (`npm run contract`; the CI fails on a deviation). Shared values:
  [`shared/README.md`](../shared/README.md).
- **Android app:** Kotlin, Compose, Hilt; 24 Gradle modules (`app`, `core-*`, `feature-*`, `baselineprofile`) with
  allowed edges that `moduleEdgesCheck` checks
  ([`Android-App/docs/MODULES.md`](../Android-App/docs/MODULES.md)). Offline storage in Room with
  SQLCipher, changes via an outbox ([`Android-App/docs/outbox.md`](../Android-App/docs/outbox.md)).
  Rules no tool checks: [`Android-App/INVARIANTS.md`](../Android-App/INVARIANTS.md).

Architecture decisions (ADR, [`Web-App/docs/adr/`](../Web-App/docs/adr/)):

| ADR | Decision |
|---|---|
| [0001](../Web-App/docs/adr/0001-frontend-stays-javascript.md) · [0009](../Web-App/docs/adr/0009-frontend-without-framework.md) | Interface in JavaScript with JSDoc types, without a framework |
| [0002](../Web-App/docs/adr/0002-inventory-owns-stock-tables.md) | The stock belongs to one area |
| [0003](../Web-App/docs/adr/0003-two-pdf-libraries.md) | Two PDF libraries |
| [0004](../Web-App/docs/adr/0004-german-names-that-stay.md) · [0005](../Web-App/docs/adr/0005-trash-kinds-english.md) · [0006](../Web-App/docs/adr/0006-wire-names-outside-the-rule.md) | German values that stay stored or on the wire |
| [0007](../Web-App/docs/adr/0007-row-security-with-account-proof.md) | Row security with account proof |
| [0008](../Web-App/docs/adr/0008-own-job-queue.md) | Own job queue in PostgreSQL |
| [0010](../Web-App/docs/adr/0010-web-processes.md) | Separate web and jobs processes |
| [0011](../Web-App/docs/adr/0011-request-signing.md) | Signed requests of the app |
| [0012](../Web-App/docs/adr/0012-contract-first-api.md) | Contract first |
| [0013](../Web-App/docs/adr/0013-conditional-sync-and-outbox.md) | Conditional lists (ETag) and batched outbox |

## Security decisions with evidence

| # | Decision | Code | Evidence |
|---|---|---|---|
| 1 | **Row security in PostgreSQL:** every request proves its account with the plain text of the session or token (`prove_account`); RLS filters. A process whose role bypasses RLS does not start in production. | [`asWebRequest`](../Web-App/src/infra/accountContext.ts#L66), [`warnAtRowSecurityBypass`](../Web-App/startup/database.ts#L40), [`checkAccountProof`](../Web-App/startup/database.ts#L56) | `rls-coverage-db`, `idor-matrix-db`, `foreign-account-all-routes-db`, `account-proof-db` |
| 2 | **Roles without superuser:** the migration role owns the schema; `brickinventory_app` and `brickinventory_jobs` are `NOBYPASSRLS`; work across accounts runs as `brickinventory_system_web` (only `sys_*` functions, migrations 0220–0225) or `brickinventory_system_jobs` (policy `system_jobs` per table). The start checks both. | [`app-role.sql`](../Web-App/postgres/app-role.sql#L258), [`web_tables`](../Web-App/postgres/app-role.sql#L115), [`jobs_tables`](../Web-App/postgres/app-role.sql#L169), [`checkJobsSystemRole`](../Web-App/startup/database.ts#L81), [`checkWebSignInTables`](../Web-App/startup/database.ts#L98) | `roles-separation-db`, `db-role-db`, `system-role-web-db`, `system-role-jobs-db` |
| 3 | **Passwords with argon2id** (64 MiB, t=3, p=1); bcrypt hashes are replaced at sign-in. | [`ARGON2_COST`](../Web-App/src/account/credentials/passwordHash.ts#L9) | `admin-hash-rounds-db`, `login-time-equal-db` |
| 4 | **Second factor for all accounts** (default `REQUIRE_SECOND_FACTOR=all`); TOTP secret encrypted with the data key, recovery codes as an HMAC per account. | [`factorDefault`](../Web-App/src/infra/config.ts#L258), [`hashCode`](../Web-App/src/factors/secondFactor.ts#L96), [`encrypt`](../Web-App/src/factors/secondFactor.ts#L131) | `second-factor-db`, `admin-second-factor-db`, `secrets-encrypted-db` |
| 5 | **Step-up for everything lasting:** email, password, factor, deletion and every new access (token, QR, passkey, household, share). | [`requireStepUp`](../Web-App/src/account/http/stepUp.ts#L15) | `step-up-db` |
| 6 | **Host and origin check** against CSRF and DNS rebinding, plus `SameSite=Strict` and a `__Host-` cookie. | [`onlyOwnOrigin`](../Web-App/src/http/origin.ts#L29), [`onlyOwnHost`](../Web-App/src/http/origin.ts#L64) | `origin` |
| 7 | **CSP without `unsafe-inline`, with Trusted Types;** foreign images only via the own proxy. Caddy sets `default-src 'none'` on its own responses. | [`startup/app.ts`](../Web-App/startup/app.ts#L168), [`Caddyfile`](../Web-App/Caddyfile) | `trusted-types-browser`, `xss-views-browser`, `csp-report`, `hsts` |
| 8 | **One way out (SSRF):** https only, fixed host list for the start and every redirect, byte and time limits. | [`hostAllowed`](../Web-App/src/infra/foreignAddresses.ts#L32), [`fetchHttps`](../Web-App/src/infra/fetch.ts#L229) | `redirects`, `fetch-helper` |
| 9 | **Start bans in production:** placeholder or short session secret, example DB password, missing `APP_BASE_URL`; `HSTS_PRELOAD` only with subdomains and one year. | [`startBans`](../Web-App/src/infra/configChecks.ts#L60), [`sessionSecretRule`](../Web-App/src/infra/configChecks.ts#L112), [`checkHstsPreload`](../Web-App/src/infra/config.ts#L261) | `start-bans`, `hsts` |
| 10 | **Brake at the edge:** Caddy allows 120 requests per minute per client address on the open sign-in paths, body at most 16 KB; finer limits stay in the server. | [`Caddyfile`](../Web-App/Caddyfile#L49) | `caddy-login-brake` |
| 11 | **App access bound to the device:** a keystore key with key attestation signs every request; from `REQUEST_PROOF_REQUIRED_FROM` (default 2027-02-01) this applies to every app access. Tokens created in the browser end after `WEB_TOKEN_MAX_DAYS` (30 days). | [`REQUEST_PROOF_DEFAULT_DAY`](../Web-App/src/infra/configEnvironment.ts#L43), [`webTokenMaxDays`](../Web-App/src/infra/config.ts#L311), [`RequestKey.kt`](../Android-App/core-security/src/main/java/ch/brickinventoryapp/security/RequestKey.kt) | `request-proof-db`, [`RequestKeyBindingTest`](../Android-App/core-data-remote/src/test/java/ch/brickinventoryapp/dataremote/RequestKeyBindingTest.kt) |
| 12 | **Android only via HTTPS;** own CA only for the own server, root via the fingerprint in the QR code. | [`network_security_config.xml`](../Android-App/app/src/main/res/xml/network_security_config.xml), [`PinTrust.kt`](../Android-App/core-security/src/main/java/ch/brickinventoryapp/security/PinTrust.kt) | [`NetworkSecurityTest`](../Android-App/core-data/src/test/java/ch/brickinventoryapp/data/NetworkSecurityTest.kt), [`CertificatePinTest`](../Android-App/core-security/src/test/java/ch/brickinventoryapp/security/CertificatePinTest.kt) |
| 13 | **Data on the device:** strict lock (keys only after authentication) on for a fresh install with a screen lock; pins and switches under a seal that only arises while unlocked. | [`settleDefault`](../Android-App/core-security/src/main/java/ch/brickinventoryapp/security/StrictLock.kt#L96), [`TrustCipher.seal`](../Android-App/core-security/src/main/java/ch/brickinventoryapp/security/TrustCipher.kt#L62) | [`StrictLockTest`](../Android-App/core-security/src/test/java/ch/brickinventoryapp/security/StrictLockTest.kt), [`TrustSealTest`](../Android-App/core-data-remote/src/test/java/ch/brickinventoryapp/dataremote/TrustSealTest.kt), [`LogoutCleansEverythingTest`](../Android-App/core-data/src/test/java/ch/brickinventoryapp/data/LogoutCleansEverythingTest.kt) |
| 14 | **Supply chain:** actions pinned by SHA, zizmor, signed images (cosign, SLSA provenance, SBOM), releases only from `main`. | [`.github/zizmor.yml`](../.github/zizmor.yml), [`release-guard.js`](../.github/scripts/release-guard.js), [`check-image.sh`](../Web-App/scripts/ops/check-image.sh) | [`release-paths.test.js`](../Android-App/tools/release-paths.test.js) |

## Performance: budgets and measurements

- **API latency:** p95 with 5000 sets, 100,000 set parts and 18,000 own parts, CI job `perf-budget`: gallery
  500 ms, by value 700 ms, by purchase price 250 ms, set detail and parts lists 300 ms, profit and loss
  1500 ms, finance overview 2000 ms, export 5000 ms
  ([`latency-budget.json`](../Web-App/scripts/ops/latency-budget.json)). Measured with the database roles of
  production, row security included; until 26 Dec 2026 the job connected as superuser, past every policy.
  On that day locally: gallery 94 ms, own parts 77 ms, profit and loss 683 ms, finance overview 653 ms;
  26 SQL statements for gallery page 1, 27 for the set valuation
  ([`LOADTEST.md`](../Web-App/docs/ops/LOADTEST.md)).
- **Browser:** Lighthouse against the demo (21,000 parts), signed in, all main views: five
  runs per page, each metric judged by its own median: desktop LCP < 1.2 s, CLS < 0.02, TBT < 100 ms; phone
  with throttling LCP < 2.5 s, CLS < 0.1, TBT < 200 ms; accessibility 100. The phone is as fast on every
  CI runner (`benchmarkIndex` 650): the CPU multiplier follows the speed measured around each run; a
  runner outside index 1040 to 5200 turns the job red
  ([`lighthouse-collect.js`](../.github/scripts/lighthouse-collect.js))
  ([`lighthouserc.json`](../Web-App/lighthouserc.json), [`lighthouserc.mobile.json`](../Web-App/lighthouserc.mobile.json)).
- **Load:** 50 concurrent users, also with the production roles, lists p95 < 150 ms, no errors, event loop p99 < 50 ms also
  during the catalogue import (CI job `load-concurrent`, [`loadtest-budget.json`](../Web-App/scripts/ops/loadtest-budget.json)).
- **Server:** conditional lists with a strong ETag and `304`
  ([`listTag`](../Web-App/src/http/conditionalList.ts#L6), `list-conditional-db`); stored
  set valuation (migration 0212); at most 15 connections per process
  ([`DEFAULT_POOL`](../Web-App/db/database.ts#L52)).
- **App:** outbox batched, at most 50 items per request, order per entry
  ([`OUTBOX_ROUTES`](../Web-App/routes/api/outbox.ts#L10), `outbox-batch-db`,
  [`OutboxBatchTest`](../Android-App/core-data-sync/src/test/java/ch/brickinventoryapp/datasync/OutboxBatchTest.kt));
  macrobenchmarks with 20,000 parts against the last runs, at most 15 % worse
  ([`benchmark-gate.json`](../Android-App/baselineprofile/benchmark-gate.json));
  why without Paging 3: [`Android-App/docs/CI.md`](../Android-App/docs/CI.md).

## Residual risks carried on purpose

Complete, with the compensating control:
[`docs/SECURITY-DESIGN.md` → Known residual risks](SECURITY-DESIGN.md#bekannte-restrisiken); app side
[`INVARIANTS.md` → Carried on purpose](../Android-App/INVARIANTS.md#bewusst-getragen).

- **A stolen session** reads and changes the collection as long as it lives; anything lasting requires the step-up.
- **Step-up without a second factor is the password** if an operator sets `REQUIRE_SECOND_FACTOR=admins`.
- **Administrators can reset any account:** detectable (announcement, emails, log), not preventable.
- **Data key on the same machine:** protects backups, not a taken-over host.
- **Code in the web process** can act account by account through the `sys_*` functions, but cannot pull a list of all hashes.
- **First pairing of the own CA in the browser:** fingerprint by hand; the app receives it via QR code.
- **Older app versions:** guest links with a plain-text token (`t=`) open until 2027-03-01, unsigned access until 2027-02-01.

## Running all checks

```bash
# Web app (in Web-App/)
npm run lint && npm run format:check && npm run deps
npm run typecheck && npm run typecheck:frontend && npm run typecheck:tests
TEST_DATABASE_URL=postgres://tester:tester@127.0.0.1:5432/cattest REQUIRE_DB=1 \
  CHROME_BIN=/usr/bin/chromium npm test        # without Chrome only with SKIP_BROWSER=1
node scripts/test-run.js test/security          # one area on its own

# Android app (in Android-App/)
./gradlew testDebugUnitTest detekt :app:lintRelease moduleEdgesCheck koverVerifyApp
./gradlew :core-security:pitest :core-network:pitest :core-offline:pitest \
  :core-data-sync:pitest :core-auth:pitest :core-data:pitest :core-data-remote:pitest
```

`REQUIRE_DB=1` is mandatory: without the variable the database tests skip themselves. The user
of `TEST_DATABASE_URL` needs `CREATEDB`. What tools check instead of tests (Biome with
`biome/*.grit`, dependency-cruiser, `scripts/checks/*`, detekt, Lint with warnings as errors,
`moduleEdgesCheck`, zizmor): [`Web-App/docs/checks.md`](../Web-App/docs/checks.md),
[`Android-App/docs/CI.md`](../Android-App/docs/CI.md). Every test names its
**counter-check** in the header: what was broken on purpose and which part then turned red.
