# Codebase map

An English map of the repository: what lives where, how a request flows, and where to look for
what. Reading time well under an hour; follow the links only for the part you work on. The
documents are English, with a German version next to each; the [glossary](GLOSSARY.md) translates
German terms that remain in code and stored values.

## The big picture

```
                    ┌──────────────── self-hosted (Docker Compose) ─────────────────┐
 Browser ──HTTPS──▶ │ your reverse proxy (TLS)      ──▶  app (ROLE=web, Express 5)  │
 Android app ─────▶ │                                       │      ▲                │
                    │                                       ▼      │ LISTEN/NOTIFY  │
                    │                      PostgreSQL 18 (row security, roles)      │
                    │                                       ▲                       │
                    │                    jobs (ROLE=jobs: job table, schedules) ──▶ Rebrickable,
                    └───────────────────────────────────────────────────────────────┘ BrickLink, Brickset,
                                                                                       lego.com, ECB
```

- **One image, two processes** from the same code: `web` answers HTTP, `jobs` works the job table
  (`FOR UPDATE SKIP LOCKED`) and the schedules. They talk only through PostgreSQL, never through
  memory ([ADR 0008](../Web-App/docs/adr/0008-own-job-queue.md), [ADR 0010](../Web-App/docs/adr/0010-web-processes.md)).
- **Contract first:** the API (`/api/v2`) is defined in Zod; OpenAPI, frontend types and the
  Kotlin types of the app are generated from it ([ADR 0012](../Web-App/docs/adr/0012-contract-first-api.md)).
- **Row security:** every request proves its account to the database (`prove_account`); RLS
  filters rows even when a query forgets `user_id` ([ADR 0007](../Web-App/docs/adr/0007-row-security-with-account-proof.md)).

## Top level

| Path | What |
| --- | --- |
| `Web-App/` | Server (Node 26, TypeScript strict, Express 5), browser UI (JavaScript with JSDoc types, no framework), Docker and operation scripts |
| `Android-App/` | Android app (Kotlin, Jetpack Compose, Hilt, Room with SQLCipher), 24 Gradle modules |
| `shared/` | Truths both apps must share: generated API interface, design tokens, color/category word lists, test corpora ([README](../shared/README.md)) |
| `docs/` | Cross-cutting docs: security model (`SECURITY-DESIGN.md`), flows, ASVS self-assessment, reviewer guide (`REVIEW-GUIDE.md`), Android release, this map |
| `.github/` | CI workflows, composite actions, the scripts they run, issue/PR templates |

## Web app (`Web-App/`)

### Layers

Checked by dependency-cruiser (`npm run deps`, ranks in `scripts/checks/layers.js`); a lower layer
never imports a higher one.

| Path | Role |
| --- | --- |
| `server.ts` | Entry point: config, database, jobs, metrics, shutdown. Nothing else. |
| `startup/` | Assembly: `app.ts` (`buildApp`, middleware order, routers), `wiring.ts` (`buildServices`: every area built once, the same for server and tests), `database.ts` (start checks), `migrate.ts` (migration service) |
| `routes/` | HTTP only: parse input through the contract, call a service, answer. Thin by rule (`biome/thin-routes.grit`). `routes/api/*` is `/api/v2`, `routes/auth/*` sign-in, passkeys, QR pairing |
| `jobs/` | Job workers: lease, dispatch, failure handling; no domain logic |
| `src/<area>/` | Domain areas: services (logic), `repository/` (SQL), optional `http/`, `jobs.ts`, `readPort.ts` |
| `src/contract/` | The API contract in Zod and the value formats it shares with the areas |
| `src/http/` | HTTP shell: contract router, error response, upload, throttle |
| `src/infra/` | Technology without domain knowledge: config, errors, logging, fetch (the only way out), clock, metrics |
| `src/i18n/` | Error, mail and PDF texts in de/en/fr/it (data only) |
| `db/` | Pool, transactions with account proof, migrations runner, `migrations/`, `base.sql` |
| `clients/` | Adapters to the outside: Rebrickable, BrickLink, Brick Owl, Brickset, lego.com, ECB, Google attestation. Reached only through `src/externalSources` |
| `public/`, `views/` | Browser UI sources (JS modules, CSS, locales; HTML fragments); built by esbuild into `dist/public/` ([frontend.md](../Web-App/docs/frontend.md)) |
| `postgres/` | Database roles and grants (`app-role.sh`, `app-role.sql`) |
| `scripts/` | `ops/` (operator scripts: secrets, CA, backup, image check), `checks/` (own lint rules), `generate/` (contract, schema snapshot), `test-run.js` |
| `test/` | Tests by area (same folders as `src/`), helpers in `test/helpers/` |
| `biome/` | Own Biome (GritQL) rules |
| `docs/` | Architecture, frontend, checks, ADRs, operation (`ops/`), OpenAPI |

### Domain areas (`src/`)

`account` (credentials, sessions, device auth, accesses, admin), `factors` (second factor),
`devices` (device keys, attestation, request proof), `household`, `profile`, `settings`,
`catalog` / `catalogSync` (sets and parts catalog from Rebrickable, BrickLink data),
`collection` (imports and exports), `inventory` (owns the stock tables, storage locations, trash),
`sets` (sets, prices, CSV import, instructions entry), `parts`, `minifigs`, `wanted` (wanted list),
`finances` (valuation, P/L, price alerts), `vouchers` (gift cards, LEGO balance lookup),
`instructions` (instruction PDFs), `images` (image proxy and cache), `shares` (read-only sharing
with guests), `management` (admin monitoring, instance setup), `jobQueue`, `throttle`, `mail`,
`idempotency`, `externalSources` (keys, quota and throttles for the clients).

Each area has the same shape ([architecture.md](../Web-App/docs/architecture.md#vorlage-eines-bereichs)):
`index.ts` (public face), `area.ts` (factory binding services to a context), `context.ts`,
service files, `repository/`. Other areas import only `index.ts`.

### How a request flows

Example: the Android app adds an item to the wanted list (`POST /api/v2/wanted`).

1. **The operator's reverse proxy** ends TLS and forwards to `app:3000`. It is not part of this repository; what it
   must do is in `Web-App/README.md` (“Reverse proxy”).
2. **Express middleware** (`startup/app.ts`): request id, per-address limit on the open paths
   (`src/http/addressLimit.ts`), host and origin check (`src/http/origin.ts`), security headers and CSP, session or bearer token, request signature of
   the app (`src/devices/requestProof.ts`), API version (`X-App-Api`, `src/http/apiVersion.ts`).
3. **Contract router** (`src/http/contractRouter.ts`): finds the route in the contract
   (`src/contract/wanted.ts`), validates body and query with Zod; invalid input never reaches the
   route.
4. **Route** (`routes/api/wanted.ts`): checks scope and write permission, calls the service via
   `d.wanted.…`.
5. **Service** (`src/wanted/*.ts`): domain rules; writes in `k.transact(async t => …)`.
6. **Transaction** (`db/transaction.ts`): opens a transaction as the runtime role and proves the
   account from the request's session or token (`prove_account`); RLS limits every row.
7. **Repository** (`src/wanted/repository/*.ts`): the SQL; only repositories contain SQL
   (`biome/sql-in-repositories.grit`).
8. **Response:** JSON; a sample is checked against the contract after sending
   (`CONTRACT_SAMPLE_PERCENT`). A refusal is a `DomainError` thrown by the service; only
   `src/http/errorKind.ts` picks the status and `errorResponse` writes it in the caller's language.
9. **Side work** (fetching prices, images, instructions) is a job: the service enqueues it, the
   `jobs` process runs it (`jobs/jobWorker.ts`, the area's `jobs.ts`) and talks to the outside only
   through `src/infra/fetch.ts` with a fixed host list (`src/infra/externalAddresses.ts`).

### Browser UI

One page (`views/index.html` assembled from fragments) and one bundle from `public/js/main.js`;
layers are directories under `public/js/` (`core`, `generic`, `components`, `views`). Texts in
`public/locales/<lang>.js` and per area in `public/locales/<area>/<lang>.js`. The guest page of a
share is `views/share.html` with its own small bundle. Details: [frontend.md](../Web-App/docs/frontend.md).

### Database

Migrations in `db/migrations/NNNN-name.sql`, forward only; new installations load `db/base.sql`
first. Read-only full schema: `db/schema-snapshot.sql`. Roles: migration (owner), app/jobs runtime
roles (`NOBYPASSRLS`), system roles for cross-account work through `sys_*` functions
([MIGRATIONS.md](../Web-App/docs/ops/MIGRATIONS.md), [`docs/SECURITY-DESIGN.md`](SECURITY-DESIGN.md)).

## Android app (`Android-App/`)

Dependencies point one way: `app → feature-* → core-*`; no feature knows another. The edges are
checked by `moduleEdgesCheck` ([MODULES.md](../Android-App/docs/MODULES.md), full table).

| Module | What |
| --- | --- |
| `app` | Navigation, Hilt entry, activity, widget |
| `feature-login` | Sign in, server setup, QR pairing |
| `feature-collection` | Gallery, set detail, wanted list, scanner |
| `feature-catalog` | Set catalog and catalog detail |
| `feature-parts` | Loose parts, minifigures, manual entries, parts lists |
| `feature-finances` | Values, vouchers, PDF viewer |
| `feature-account` | Settings, own shares |
| `feature-management` | Admin monitoring |
| `feature-share` | Read-only guest view of a share |
| `core-ui`, `core-ui-inventory`, `core-ui-shell`, `core-ui-state` | Design system; domain building blocks several features draw; frame of the app; UI state without Compose |
| `core-state` | Session and app-wide view models |
| `core-data-api` | Interfaces the features see (pure Kotlin) |
| `core-data`, `core-data-remote`, `core-data-collection`, `core-data-sync`, `core-data-share` | Data layer: base, transport (Retrofit/OkHttp), repositories, outbox sending and background work, shares |
| `core-offline` | Room + SQLCipher offline store and outbox ([outbox.md](../Android-App/docs/outbox.md)) |
| `core-network` | Server guard interceptor, address rules, request signing |
| `core-security`, `core-auth` | Keystore vault, certificate pins, request key; app lock and step guard |
| `core-contract` | Wire types generated from `Web-App/docs/openapi-v2.json` (`npm run contract`) |
| `core-model` | Domain types and pure rules (pure Kotlin) |
| `core-resources` | Strings in all languages, fonts, `AppLog` |
| `baselineprofile` | Baseline profile and macrobenchmarks |

A user action flows: screen (feature, Compose) → view model (`core-state` or feature) → repository
interface (`core-data-api`) → implementation (`core-data-*`) → offline store and outbox
(`core-offline`) → `OutboxWorker` sends to the server (`core-data-sync`) through Retrofit
(`core-data-remote`) with a signed request (`core-network`, key from `core-security`).
Invariants no tool checks: [`Android-App/INVARIANTS.md`](../Android-App/INVARIANTS.md).

## Where to find …

| I want to … | Look at |
| --- | --- |
| add an API field | `Web-App/src/contract/<area>.ts`, then `npm run contract` (updates OpenAPI, frontend types, Kotlin) |
| add a setting | `Web-App/src/infra/config.ts` (+ `configEnvironment.ts`), `.env.example`, `compose.yaml` `x-settings` |
| change a UI text | `Web-App/public/locales/*.js`; `Android-App/core-resources/src/main/res/values*/strings.xml`; words from [`ui-glossary.md`](ui-glossary.md) |
| add a migration | `Web-App/db/migrations/`, rules in [MIGRATIONS.md](../Web-App/docs/ops/MIGRATIONS.md) |
| call an external service | `Web-App/clients/`, host list `src/infra/externalAddresses.ts`, via `src/externalSources` |
| add a background job | the area's `jobs.ts` (`JobKindRegistration`) |
| understand a security decision | [`docs/SECURITY-DESIGN.md`](SECURITY-DESIGN.md), [`security-flows.md`](security-flows.md), [`REVIEW-GUIDE.md`](REVIEW-GUIDE.md) |
| see why the code is like this | `git log -p -- <file>`; architecture decisions in `Web-App/docs/adr/` |
| see which lint rules exist | [`Web-App/docs/checks.md`](../Web-App/docs/checks.md), [`Android-App/docs/CI.md`](../Android-App/docs/CI.md) |
| operate a server | [`Web-App/docs/ops/`](../Web-App/docs/ops/), requirements in [REQUIREMENTS.md](../Web-App/docs/ops/REQUIREMENTS.md) |
| know which third-party data is used | [THIRD-PARTY-DATA.md](THIRD-PARTY-DATA.md) |
