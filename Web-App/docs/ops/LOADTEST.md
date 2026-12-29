# Load test (`npm run loadtest`)

*[Deutsch](LOADTEST.de.md) · English*

`scripts/ops/loadtest.js` fills an **empty** test database with a household of
realistic size (`scripts/ops/household-seed.js`: 800 sets, 60,000 parts, 400 loose parts, 300 loose figures, two
linked accounts and one apart, market prices in the accounts' currency with 900 days of history)
and measures the endpoints that a session really touches:

```sh
npm run build
TEST_DATABASE_URL=postgres://…/lasttest npm run loadtest -- --users 20 --duration 10 [--budget]
```

The output has three parts:

1. **alone**: median of five calls without background load.
2. **Database cost per request**: SQL statements and connections taken from the pool
   per request (mean of five). This number does not depend on the machine
   and is the reliable comparison between two states. With `--budget` the
   script compares it with `scripts/ops/loadtest-budget.json` and ends with code 1 above the budget.
3. **p50/p95/max** under `--users` concurrent users (`--duration` is the duration in seconds).
   All of them share one account, so its waiting room for finance answers grows with `--users`; two at a time run as
   in operation.

After filling, the script builds the parts summary the way the job
`parts_summary` does; parts statistics and parts list then read as in a real household.

The address in `TEST_DATABASE_URL` belongs to a **superuser**: it empties the database, creates the roles
of [`postgres/app-role.sh`](../../postgres/app-role.sh) under names of its own (`loadtest_<database>_…`,
removed at the end), lets the migration role build the schema and seeds the rows. Everything measured runs
as the web process does in production (`brickinventory_app` with `brickinventory_system_web` beside it), so
row security and its account proof are part of every number; the catalogue import runs as the jobs roles.
If the measured role escapes row security, the script stops. **Before 26 Dec 2026 the script measured as
superuser**, past every policy: the tables further down are from that time and too low by what
the policies cost.

If the household has no market prices, the script stops: the finance endpoints would compute on nothing.

## The same household to look at (`npm run seed`)

```sh
npm run build
TEST_DATABASE_URL=postgres://…/seed npm run seed -- --sets 3000 --out /tmp/seed
PORT=3000 node --env-file=/tmp/seed/web.env dist/server.js
```

`scripts/ops/seed.js` **empties** the database, fills it with the household of the load test and writes `web.env` and
`jobs.env` for a server as the application's own roles. The address belongs to a superuser. It prints the accounts
and their password. Every value follows from its row's number, so each run holds the same collection; only the dates
move with the day.

| Parameter | Default | Meaning |
|---|---:|---|
| `--sets` | 800 | sets of the main account; partner a fifth, child a tenth, the account apart a quarter of it |
| `--parts-per-set` | 75 | kinds of parts per set |
| `--manual-parts` | 400 | loose parts with a purchase each |
| `--manual-figs` | 300 | loose minifigures with a purchase each |
| `--history-days` | 900 | age of the price history |
| `--daily-history` | off | a price for every day instead of a weekly one after 90 days |
| `--out` | `brickinventory-seed` in the temp folder | folder for `web.env` and `jobs.env` |

## Latency budget (`--latency`)

```sh
npm run build
TEST_DATABASE_URL=postgres://…/lasttest npm run loadtest -- --sets 5000 --parts-per-set 20 --latency
```

fills a large collection (5000 sets, 100,000 set parts, 18,000 manual parts with purchases,
market prices and 900 days of history), then collects the statistics (`ANALYZE`) and measures per endpoint the p95 of `runs`
consecutive calls after a warm-up call: gallery, gallery by value (first and
deep page) and by purchase price, set detail and its parts, own parts, profit and loss, finance overview and data export. Above a value from
`scripts/ops/latency-budget.json` the script ends with code 1; the run under concurrent
users is then skipped. The CI starts it in `web-ci.yml` (job `perf-budget`). The values have
headroom for a shared runner; they are lowered as soon as the runs show it.

- **Statistics and vacuum:** the seed ends with `VACUUM (ANALYZE)`. Without the statistics the value sort of
  the gallery depended on whether autovacuum had already seen the freshly filled tables (500–850 ms instead of
  50 ms); without the vacuum, autovacuum worked through them during the measurement.
- **Export:** an endpoint can have its own `runs` in `latency-budget.json`. The export is
  a job start, and an account may start 20 jobs in five minutes (`JOB_BUDGET`,
  `src/http/apiThrottle.ts`); it therefore measures ten calls instead of twenty. The brake stays.

Outside the latency run the script creates 400 manual parts: enough for a query per part
to stand out in the performance budget.

### Measurement of 27 Dec 2026 (first one with market prices)

Until this day the seed wrote its prices in EUR while accounts count in CHF: every finance number before it is that
of a collection **without** market prices and history. The seed now writes the accounts' currency, 900 days of
history and a household of three, and the script checks it. PostgreSQL 16, four shared cores with a load average
around 20 (other runs beside it), p95 of 20 calls, all columns with the new seed:

| Endpoint | Budget | before | statements reworked | with `price_curves` |
|---|---:|---:|---:|---:|
| Profit and loss | 1500 | 934 | 1090–1183 | 867–890 |
| Finance overview | 2000 | 6792 | 3245–3702 | 1105–1362 |
| Finance overview with parts and figures | 2000 | 8577 | 3702–3967 | 1470–1477 |
| Value curve | 1000 | 56,804 | 1634–2167 | 466–575 |

The last column is from two runs at a load average of 7 and 17. The budgets leave at least a third above it, so they hold on a
busy runner and still turn red long before the state of the column beside it. With 3000 sets a single overview takes
0.6–0.8 s at best and 0.7–1.0 s in the median, with parts and figures 0.8–1.1 and 1.0–1.6 s; nobody measured on an idle
machine. The rest is spent on valuing 18,000 loose parts, about 0.55 s of it in Node.

**Where the time went (3000 sets, one request, 2.2 s):** looking up the last price of each month 1.2 s, the last week for
the change since the day before 0.3 s, loose parts with their purchases and prices 0.2 s, Node 0.5 s. `price_curves`
(migration 0314) holds what a curve needs of each history, kept by triggers: both lookups became one read of 0.1 s.

The first two columns by statement, on 1.7 million set prices, 400,000 part prices and 120,000 figure prices:

| Statement | before | after |
|---|---:|---:|
| Curve by month, one year | 4.8–6.5 s | 1.1–1.6 s |
| Curve by month, everything | 7.7–9.0 s | 2.0–2.8 s |
| First recorded price of 5000 sets | 1.6–2.7 s | 0.2–0.4 s |
| Parts list of a household (145,000 summary rows), page and count | 450 ms | 130 ms |

With `--concurrent` (50 users, household of three with 800 sets, two runs, load average 11 to 19) the lists' p95 was
96–210 ms: the parts list, which sums up three accounts, 176 and 210 ms, every other list at most 167 ms. The limit is
250 ms for that reason, 150 before the household and its prices. While the catalog import ran, up to 230 ms.

The time hardly depends on the length of the history. Old and new code gave the same answers on this data, for every
period of the overview with parts and figures, and for the parts list in every order, with every filter and with
cursors.

### Measurement of 26 Dec 2026 (as the app's role)

First measurement with row security, before and after the performance round of that day. Four shared cores with
other runs beside them, p95 of 20 calls:

| Endpoint | Budget | before | after |
|---|---:|---:|---:|
| Gallery (page 1) | 500 | 99 | 94 |
| Gallery by value (page 1) | 700 | 68 | 77 |
| Gallery by value (page 40) | 700 | 80 | 72 |
| Gallery by purchase price (page 1) | 250 | 269 | 85 |
| Set detail | 300 | 31 | 25 |
| Parts of a set | 300 | 146 | 70 |
| Own parts (page 1 of 18,000) | 300 | 1026 | 77 |
| Profit and loss | 1500 | 681 | 683 |
| Finance overview | 2000 | 600 | 653 |
| Finance overview with parts and figures | 2000 | 983 | 841 |
| Value curve | 500 | 53 | 23 |
| Data export (ZIP) | 5000 | 206 | 260 |

With `--concurrent` (50 users, load average 12): lists p95 81–115 ms as the app's role, 54–89 ms as superuser; the
difference is what the old numbers left out.

### Measurement of 20 Dec 2026 (perf-budget, PR #204)

Red before: profit and loss and finance overview read the BrickLink colour table (`rb_colors`) once per
manual part, because an empty table is not remembered across requests (21,600 identical
queries, 1.2 s per request). Now a parts valuation reads it once (`blColorResolver`,
`src/finances/calculation/blLookup.ts`). Locally, four shared cores, p95 of 20 calls:

| Endpoint | Budget | before | after |
|---|---:|---:|---:|
| Gallery (page 1) | 500 | 71 | 63–82 |
| Gallery by value (page 1) | 700 | 881 | 50–53 |
| Gallery by value (page 40) | 700 | 72 | 61–72 |
| Profit and loss | 1500 | 2866 | 454–498 |
| Finance overview | 2000 | 2919 | 469–521 |
| Data export (ZIP) | 5000 | HTTP 429 | 164–167 |

A stored valuation of parts and figures (like `set_valuation`) is not needed after this: the
remaining time is shared by SQL (around 250 ms, of which 120 ms is the list of manual parts) and
assembling the 2 MB response. It would also depend on the clock (cache duration, reporting missing prices).

## Performance budget (since 18 Dec 2026)

`test/ops/loadtest-script-db.test.js` starts the script with `--budget` (20 sets, 60 users,
one second). The test turns red if an endpoint needs more statements or connections per
request than `loadtest-budget.json` allows, or if an endpoint is missing there. The numbers
do not depend on the size of the collection (the queries are batched), so 20 sets are enough.

Since 27 Dec 2026 the measured account is the main account of a household of three, which costs up to two statements
more (the freshness of the parts summary is asked per account), and the overview reads a second curve for the change
since yesterday, because there is a history now. Since 20 Dec 2026 the run creates manual parts; profit and loss and
finance overview thus count 30 statements (budget 32). Without the manual parts it went unnoticed that they issued one query
per part.

The budgets include the entrance: session, password change, second factor and throttle take
four connections and around twelve statements before every route. Every route reads in **one**
transaction, so the connection budget is 5 everywhere. A budget is lowered as soon as a
change makes things cheaper; raised only with a reason in the commit message.

## Round of 18 Dec 2026: finances and parts in one transaction

Switched to `readsTogether()`/`readTogether()` (`src/infra/area.ts`):
set valuation, parts and figure valuation, profit and loss, finance overview, parts list,
parts statistics, part colours and categories.

What was needed for this:

- **BrickLink numbers** (`src/finances/calculation/blLookup.ts`): the memo table held on to the
  loader of the first caller; the loader now comes with every call.
- **Reporting missing prices** runs in the transaction behind a savepoint; profit and loss and
  overview value parts and figures one after the other.
- **Parts list**: the check for missing BrickLink numbers ran after every page over a
  separate connection; now in the transaction and per view at most every five minutes.
  Loading over the network and the fallback source of a set run after the COMMIT.
- **Parts summary**: the rebuild is a job (`parts_summary`, one per account) and
  writes only changed groups; no `ANALYZE` any more, instead own autovacuum thresholds
  (migration 0197).

Fewer statements in the transaction:

- Account value and global fallback in one query; the valuation reads currency,
  price guide, language and cache duration together, profit and loss currency and cache duration.
- Sub-accounts and parent accounts of the household in one query.
- Profit and loss: current price and first price from the history in one query.

Measured on 19 Dec 2026 with `--users 20 --duration 10` (800 sets, entrance included). The
budget in `loadtest-budget.json` lies two statements above. The valuation is two more expensive than
estimated: the reporting of missing prices never arrived in the transaction before (system frame of the
queue); now it creates the account's job behind its savepoint.

| Endpoint | Statements 17 Dec | 19 Dec | Budget | Connections 17 Dec | 19 Dec |
|---|---:|---:|---:|---:|---:|
| Gallery (page 1) | 29 | 26 | 28 | 5 | 5 |
| Gallery (page 5) | 28 | 25 | 27 | 5 | 5 |
| Minifigures | 21 | 20 | 22 | 5 | 5 |
| Parts list | 32 | 20 | 22 | 8 | 5 |
| Parts search | – | 20 | 22 | – | 5 |
| Parts statistics | 38 | 22 | 24 | 10 | 5 |
| Set valuation | 78 | 27 | 29 | 18 | 5 |
| Profit and loss | 82 | 23 | 25 | 18 | 5 |
| Finance overview | 82 | 23 | 25 | 18 | 5 |

Response times of the same measurement (ms; shared machine, only an indication):

| Endpoint | alone | p50 | p95 |
|---|---:|---:|---:|
| Gallery (page 1) | 32 | 370 | 599 |
| Gallery (page 5) | 26 | 387 | 666 |
| Minifigures | 54 | 431 | 534 |
| Parts list | 265 | 888 | 1114 |
| Parts search | 265 | 853 | 1168 |
| Parts statistics | 77 | 448 | 669 |
| Set valuation | 58 | 896 | 1459 |
| Profit and loss | 59 | 708 | 1242 |
| Finance overview | 42 | 405 | 511 |

Further changes of the same round that affect the times under load, not the statements:

- **Set list**: a sort by own columns (date, name, number, year, quantity) first chooses
  the page and sums only its purchases (`LATERAL`); previously the purchases of all sets were
  aggregated and then cut. In addition keyset pages (`cursor`, `next_cursor`) in the
  order of the date: a deep page costs as much as the first.
- **CSV import and voucher PDF** parse and unpack without holding the event loop;
  the sampling contract check skips responses above 256 K characters.
- **Compression** behind Caddy is done by the proxy (`encode zstd gzip`), no longer by the app;
  static files with a content hash in the address are `immutable` for one year.

The load test talks to the app directly, without Caddy: it would therefore measure the app without compression only
if it sent `X-Proxy-Encodes: 1`. It does not; its times stay comparable with the earlier ones.

## Measurement of 17 Dec 2026 (performance round)

Before: state `14971db0`. After: with the check function `assert_context_unchanged`
(migration 0167) instead of the DO block, the read paths set list and figure list in one
transaction (`readTogether`, `src/infra/area.ts`) and the value sort that only reads
the rows of the page.

### Database cost per request

| Endpoint | Statements before | after | Connections before | after |
|---|---:|---:|---:|---:|
| Gallery (page 1) | 67 | 29 | 15 | 5 |
| Gallery (page 5) | 62 | 28 | 14 | 5 |
| Minifigures | 27 | 21 | 7 | 5 |
| Parts list | 32 | 32 | 8 | 8 |
| Parts statistics | 38 | 38 | 10 | 10 |
| Set valuation | 78 | 78 | 18 | 18 |
| Profit and loss | 82 | 82 | 18 | 18 |
| Finance overview | 82 | 82 | 18 | 18 |

The five connections of the gallery that remain are taken by the steps before the route; the
list itself reads over one (test `set-list-value-sort-db`).

Finances and parts still run per query: the finance calculation calls services that are not
rebuilt via the transaction (BrickLink numbers), and the parts list triggers the rebuild of the summary
in the background. In a transaction both abort with
`UnboundQuery` or after the COMMIT.

### Response times (ms)

Measured on a shared machine with a load average of 18–25 (other test runs ran
in parallel). Before and after alternated twice; the table shows the second
pair. The spread between two runs of the same state is larger than the difference
between the states; the times are therefore only an indication, the database costs above are the evidence.

| Endpoint | alone before | after | p50 before | after | p95 before | after |
|---|---:|---:|---:|---:|---:|---:|
| Gallery (page 1) | 162 | 126 | 600 | 611 | 948 | 824 |
| Gallery (page 5) | 146 | 138 | 699 | 578 | 912 | 757 |
| Minifigures | 48 | 48 | 445 | 503 | 723 | 896 |
| Parts list | 2227 | 1750 | 907 | 1167 | 1165 | 6019 |
| Finance overview | 93 | 60 | 549 | 523 | 815 | 1275 |

There is no threshold for the times in the CI: they spread on shared runners as above.
The database costs per request, on the other hand, are checked by the performance budget (above) since 18 Dec 2026.
