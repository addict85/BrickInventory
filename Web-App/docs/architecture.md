# Architecture of the web app

*[Deutsch](architecture.de.md) · English*

Where things belong. The rules themselves are checked by tools, not by this page: layers and imports by
dependency-cruiser (`npm run deps`, ranking in `scripts/checks/layers.js`), bans in the code by Biome
(`biome/*.grit`), types by `tsc` (strict). All own rules with tool and counter-check:
[`checks.md`](checks.md). Whoever changes something for the first time: [`first-change.md`](first-change.md).
The interface: [`frontend.md`](frontend.md). Decisions with reasoning: [`adr/`](adr/).

## Processes

One image, three roles (`ROLE`): `web` (HTTP: interface, `/api/v2`, image proxy, `/metrics`), `jobs`
(table `jobs`, schedules) and `both` (development only; in production only with
`ROLE_COMBINED_CONFIRMED=1`). Processes talk via PostgreSQL (tables, `LISTEN/NOTIFY` in
`db/pgNotify.ts`) or advisory locks, never via memory; several web processes on one database are
intended (what they share and what stays per process: [UPGRADE.md](ops/UPGRADE.md#mehrere-web-prozesse)).
State that is deliberately process-wide names its reason in `REASONS` (`src/infra/processWide.ts`).

## Layers

```
server.ts       only starts: configuration, database, jobs, metrics, shutdown
startup/        wires up: app.ts (buildApp, ROUTERS), wiring.ts (buildServices)
routes/         HTTP: input via the contract, call a service, respond
jobs/           job workers, no domain logic
src/<area>/     services (domain logic), repository/ (SQL), http/ (HTTP side of the area)
db/, clients/   database and the outside world
src/http/       HTTP shell: error response, upload, throttle, contract router
src/contract/   API contract (zod) and the value formats it shares with the areas
src/infra/      technology without domain knowledge: errors, configuration, log, fetch, clock
src/i18n/       lowest level: error, mail and PDF texts, data only
```

- An area imports only areas of lower levels (`LEVELS`), others only via their `index.ts`.
  `src/infra` knows no area.
- Routes are factories (`buildXRouter(d)`), call services only via `d`, catch nothing
  (`biome/thin-routes.grit`) and touch no files. The service makes the decisions.
- Time comes via `k.clock` (`biome/clock.grit`), configuration via `k.config`; only the start reads
  `config()` (`biome/config-at-start.grit`). Outbound requests only via `src/infra/fetch.ts`.

<a id="vorlage-eines-bereichs"></a>

## Template of an area

```
index.ts        public side: others import only this (plus http/index.ts)
area.ts         factory createX (buildArea): binds the services to the context
context.ts      dependencies and bound repositories (k)
<name>.ts       services; a service takes the context k as its first parameter
repository/     SQL over the own tables, one file per table group
readPort.ts     SQL building blocks over own tables for higher areas (optional)
readContract.ts / readModel.ts   what this area reads from higher ones (optional)
http/           Express side of the area (optional)
jobs.ts         the job kinds of the area (optional)
```

`startup/wiring.ts` builds all areas in `buildServices`; server and tests call the same
function. It hands an area every service built before it; which of them, and which groups of the
configuration (`src/infra/config.ts`), the area may use is said by its `Dependencies` type in
`context.ts`, and only there. A large area forms sub-areas with their own `index.ts` that share context and
repositories; the model is `src/account/` (`ACCOUNT_LAYERS` in `layers.js`: `credentials`,
`session`, `deviceAuth`, `accesses`, `accounts`, `login`, `registration`, `admin` above the core in the
root folder). A facade stays narrow: `scripts/checks/check-facade-width.js` allows, without exception,
at most 45 services per `area.ts`; the limit leaves room so that a sub-area follows from a task, not
from a number. A wider area splits off a task into `<area>/<part>/`
(`SUB_AREAS` in `layers.js`): its own `area.ts` with the `access` and the dependencies of the root,
its own key in `Services`. Rules: `sub-area-only-via-index`, `sub-area-to-sibling-via-index`,
`area-root-below-sub-areas`, `sub-area-not-to-assembly`. Today: `jobQueue` (`jobTracking`, `jobState`,
`jobAdmin`), `catalog` (`bricklink`, `catalogPieces`), `sets` (`setCsvImport`, `setPrices`),
`inventory` (`storageLocations`, `inventoryTrash`), `finances` (`priceAlerts`), `shares`
(`guestViews`), `images` (`imageMisses`), `management` (`instanceSetup`). A sub-folder without its own
facade (`sets/instructions`) delivers its module via the `index.ts`, and the root binds it.

A facade with only one or two callers belongs to its root, unless it is a task of its own
(`instanceSetup`, `setCsvImport`, `setPrices`, `imageMisses`, `jobAdmin`); `idempotency` is an area of its own with its own tables.

Services are bound with `bindAll(k, module, [names])` (`src/infra/area.ts`), without names all
exports of a pure service module; `bound(k)(f)` only for generic functions whose type parameters
a mapped type would lose.

## Data access

- **SQL** lives only in `src/<area>/repository*`, `readPort.ts` and `db/`
  (`biome/sql-in-repositories.grit`).
- **Multi-step writing** is a service with `k.transact(async t => …)`; the body writes only
  via `t` (`biome/transaction-body.grit`), nesting creates a savepoint. A query on the
  unbound handle in the middle of a transaction throws `UnboundQuery`.
- **Owner:** every table belongs to one area (`scripts/checks/table-owners.js`); only that area writes
  into it, and `check-table-owners.js` reports foreign write and read accesses. Whoever reads foreign data:

| Reader | needs | Way |
|---|---|---|
| above the owner | rows or an answer | service of the owner (`k.<area>.…`) |
| above the owner | the table in its own query | read port `src/<owner>/readPort.ts` |
| below the owner | the table in its own query | `readContract.ts`, `wiring.ts` passes the ports in |
| below the owner | only finished rows | read model `readModel.ts`, implemented by the owner |

  The service is the normal case. Why `src/inventory` owns the stock tables:
  [ADR 0002](adr/0002-inventory-owns-stock-tables.md).
- **Schema:** the truth is the migrations (`db/migrations/`, rules and numbers in
  [`ops/MIGRATIONS.md`](ops/MIGRATIONS.md)). The other sources each have one task; none replaces
  another:

  | File | Role | Created by |
  |---|---|---|
  | `db/base.sql` | is loaded into an empty database: schema up to the cut-off, afterwards only newer migrations run. Frozen until the yearly cut-off, so it shows older names that newer migrations rename | `npm run schema:snapshot` (`pg_dump` 18) |
  | `db/schema-snapshot.sql` | for reading only: the whole schema after all migrations, for review and diff | `npm run schema:snapshot` |
  | `db/foldedMigrations.ts` | checksums of the cut-off migrations: an old database with a changed history still stops | by hand at the cut-off |
  | `db/rows.ts` | row types per table for TypeScript | `npm run schema:rows` |

  `NUMERIC` arrives as `number`, counts with `::int`.
- **Derived states:** whatever is expensive over a whole collection is kept by the area as a table together with
  the state it was built from: the parts summary (`parts_summary`, one job per account)
  and the set valuation per viewer and view (`set_valuation`, migration 0212; the gallery sorts
  and pages over it in SQL, `/pnl` and the finance overview read it). Counters that triggers increment at
  every change (`parts_version_user`, `valuation_version_user`) and, for prices and rates, the noted changes
  of the scope's own sets (`list_changes_global`, `heldSetsChanges()`) say whether the state is still valid; an
  outdated one is recalculated, never delivered. A price of a set the scope does not hold changes nothing for it.
  Storing the valuation is secondary: in a reading transaction
  a savepoint, otherwise a separate short transaction; if it fails, the request answers from its
  own calculation.
- **Price history:** one row per item, condition, currency, price service and UTC day (the unique index
  `idx_*_price_history_source_day` serves every read). Statements read prices through `currentPrices()`
  (`src/finances/readPort.ts`), which leaves only the chosen service's rows; a history over time (dialogs, value curve) reads both services, so it goes
  on after a switch, while a gain and the change of the day compare within one service; BrickLink answers per item, Brick Owl from
  its daily file in `bo_prices` (`src/finances/brickowlSync.ts`). Both sit behind one interface, `src/finances/priceSource/source.ts`; only `src/finances/priceService.ts` knows which services exist and which one is chosen. The daily cleanup (`src/finances/priceHistory.ts`) thins everything older than 90 days to one
  price a week. The last price of a month and the first one of an item always stay: the value curve reads the former,
  an item without a purchase price is measured against the latter. What a curve needs of each history (first price,
  last price per month, the last 35 days) stands ready in `price_curves`, one row per item and service; triggers on the
  histories keep it (migration 0314), so no code writes it.
- **Settings:** `src/settings/registry.ts` holds per key the area, default and rule; readers
  use `settings.globalSetting(key)` instead of their own defaults.

## Errors

- A refusal is a `DomainError` with an `ErrorKind` (`failDomain()`, `notFound()`). Only
  `src/http/errorKind.ts` chooses the status, only `errorResponse` writes the response (with `request_id`).
  Services do not return a refusal as a result.
- Read paths with parts that may fail use `attempt()` or `Degradations` and name
  them in `degraded`.
- `logAndContinue('label')` only for side effects without consequences for the result; silent catches
  are forbidden by `biome/silent-catch.grit`. Signals are error classes, not strings.
- Every log line is JSON with the identifier of the request (`X-Request-Id`); metrics count per
  route pattern of the contract.

## Row security (RLS)

Row security catches a forgotten filter on `user_id`. “Who is asking” lives in one place,
in the calling frame (`src/infra/accountContext.ts`, the only `AsyncLocalStorage`): the request sets
it, a job too (`runAsJobAccount`), work across accounts enters the system frame
(`inSystemContext`). From this, `db/transaction.ts` proves the account per transaction: a request
with the plain text of its session or token (`prove_account`), a job with
`assert_account`, which only the jobs role may use. Injected SQL thus chooses no other account.

- In tables with account data the runtime role sees only rows of the verified account and
  its direct sub-accounts; credentials only the account itself. Tables with policies enforce
  the protection for their owner too (`FORCE`).
- The guest of a share proves their guest session (`prove_share`); only `share_read` and the
  masking views in `guest_read` then open the owner's rows ([`sharing.md`](sharing.md)).
- Without row security (`users`, `global_settings`, catalogues, caches) the filter in the
  repository and the role privileges (`postgres/app-role.sh`) protect. The system roles check the
  authorisation themselves. More: [`docs/SECURITY-DESIGN.md`](../../docs/SECURITY-DESIGN.md).

## API contract

`src/contract/` describes every route with zod. `npm run contract` writes from it
`docs/openapi-v2.json`, `frontend-types/contract.d.ts`, the Kotlin types and Retrofit interfaces
of the app and `shared/app-interface.json`; the CI is red if anything deviates afterwards. A route
registers via its key (`router.endpoint('GET /api/v2/sets/:setNumber', …)`), the
contract checks the input, and the service takes the typed result. New paths in English, plural,
with hyphens, fields `snake_case`; exceptions for published clients:
[ADR 0006](adr/0006-wire-names-outside-the-rule.md).

## Decisions (ADR)

| ADR | Topic |
|---|---|
| [0001](adr/0001-frontend-stays-javascript.md) | The interface stays JavaScript with JSDoc types |
| [0002](adr/0002-inventory-owns-stock-tables.md) | `src/inventory` owns the stock tables |
| [0003](adr/0003-two-pdf-libraries.md) | Two PDF libraries |
| [0004](adr/0004-german-names-that-stay.md) | German names that stay (stored values) |
| [0005](adr/0005-trash-kinds-english.md) | Trash kinds `teil`/`figur` become English |
| [0006](adr/0006-wire-names-outside-the-rule.md) | Wire fields outside the naming rule |
| [0007](adr/0007-row-security-with-account-proof.md) | Row security with account proof, one connection per request |
| [0008](adr/0008-own-job-queue.md) | Own job queue in PostgreSQL |
| [0009](adr/0009-frontend-without-framework.md) | Interface without a framework |
| [0010](adr/0010-web-processes.md) | One image, separate roles, several web processes possible |
| [0011](adr/0011-request-signing.md) | Device-bound tokens with signed requests |
| [0012](adr/0012-contract-first-api.md) | Contract first: Zod, OpenAPI, Kotlin |
| [0013](adr/0013-conditional-sync-and-outbox.md) | Conditional lists and batched outbox |

A new decision gets the next number, states status, decision and reasons and is entered
here. The history of a place in the code belongs in the commit message (docs/CONTRIBUTING-RULES.md).
