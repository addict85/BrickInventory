# Changes

*[Deutsch](CHANGELOG.de.md) · English*

All notable changes of the web app are listed here, in the format of
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); the versions follow
[Semantic Versioning](https://semver.org/). A tag `vX.Y.Z` on `main`
publishes the images with this section as the release text
([`docs/RELEASING.md`](../docs/RELEASING.md)).

What changes for operators is in [`docs/ops/UPGRADE.md`](docs/ops/UPGRADE.md)
(“Breaking steps per version”). Why the code changed is in the
commit message of the change (in German before 23 December 2026): `git log -p -- <file>` and `git blame` find it.

The former change history (folder `CHANGELOG/`, 13 parts, addenda up to 154,
around 14,600 lines, in German) is completely in git:

```sh
git show 83d65e5d:Web-App/CHANGELOG/README.md          # table of contents
git ls-tree --name-only 83d65e5d Web-App/CHANGELOG/    # the parts
git grep -n "search term" 83d65e5d -- Web-App/CHANGELOG
```

## [Unreleased]

## [2.2.0] - 2026-12-27

Migrations 0290–0311, all quick.

### Security

- Voucher PDFs are read and exported in a process of their own with a memory and a time limit, and unpack only up to a
  fixed size: a small file made for it could exhaust the server's memory or hold up every request. An export covers at
  most 300 cards; an original that cannot be read is drawn anew instead of ending the export.
- A request still open when its session ends (sign-out, another device ending it) no longer brings the session back.
- Resending a share invitation also ends a confirmation that was still running with the old link.
- `POST /api/v2/outbox/batch` counts every entry towards the request budget instead of one for up to 50 entries.
- The database roles of app and jobs only read the list of applied migrations and only append to the log table; old log
  lines are removed by the hourly cleanup.
- A change of the mail server is reported to all administrators, through the previous mail server.
- The request proof has a version 3 that also signs the address of the server, so a proof does not hold at another one.
  The server accepts it next to versions 1 and 2 and announces it in `GET /api/v2/auth/me` when `APP_BASE_URL` is set.

### Added

- The detail of a set has a link “Show parts & minifigures”. It opens the build list for this set with every row
  complete; whoever lacks something reduces “Have” and creates the BrickLink XML at once. What is missing is saved with
  the set, the detail shows the number, and the way back leads to the detail again. A list composed by hand waits
  meanwhile.
- Missing parts go with their set: to the trash and back, to another account and, as the column `missing_parts`, into
  the CSV export and import of the sets. New routes: `GET` and `PUT /api/v2/sets/{set_number}/missing-parts`.

### Changed

- On the phone the rows of the build list fit the screen: the name stands below the number.
- Voucher PDFs count towards the account's upload quota (`UPLOAD_QUOTA_MB`) like uploaded instructions.
- The parts search finds names captured by hand in German again and the catalog's English ones with the same word:
  “Stein” finds «Stein vom Flohmarkt» and “Brick 2 x 4”.
- Own parts open in a fraction of the time (18,000 parts: 1.0 s to 0.1 s per page); the gallery by purchase price,
  the set detail and the finance tab are faster too, and prices fetched for other accounts' sets no longer make
  one's own valuation start over.
- `GET /parts/manual` without `page_size` ends at 50,000 parts; `total` names all of them. `search_also` is a second
  search text for the parts lists, `GET /settings/raw` also names `effective_condition`.

### Fixed

- After a reload the address of a page keeps its filters; until now it lost them when the page loaded late.
- A large import no longer holds up everyone's background jobs: parts-list PDFs and imports someone waits for go first
  and keep a place free (from `JOB_PARALLEL=2`), and accounts take turns.
- A schedule (prices, cleanup) whose next run could not be entered is entered again within minutes, not only at the
  next start.
- Sorted by year, name or price, a large collection repeated some sets while scrolling and never showed others; the
  same for one part in several colours among the own parts.
- A share without the finances shows no purchase prices, whatever the app that created it sent; existing shares are
  corrected.
- Leaving a page while images load no longer leaves open files and temporary files behind on the server.
- Tiles without a picture show the placeholder, quantity and price centred.

## [2.1.0] - 2026-12-26

Operators: `compose.yaml` renames the containers; whoever takes it over adjusts an own proxy and scripts
([`docs/ops/UPGRADE.md`](docs/ops/UPGRADE.md#container-names)). The images alone run with the `compose.yaml` of 2.0.0 too.

### Added

- The server proves itself to the signed-in Android app with the sign-in both already share: the app confirms a lost
  pin or a new server key under a public certificate without a QR code or a typed fingerprint. Needs the app version
  that asks for it; older apps and servers work as before. With a proxy in front of Caddy or instead of it set
  `TLS_PROOF_ADDRESS` ([`docs/ops/UPGRADE.md`](docs/ops/UPGRADE.md#server-nachweis)).

### Changed

- Containers are named service first (`app-brickinventory`, `db-brickinventory`, …); an own proxy forwards to
  `app-brickinventory:3000` ([`docs/ops/UPGRADE.md`](docs/ops/UPGRADE.md#container-names)).

### Fixed

- Android app: a server key recorded in the background while the phone was locked no longer makes the app forget
  whom it trusts and ask for its own server after the next start.
- Android app: the catalog keeps its year bar when the phone was locked in between, and “Try again” brings it back.
- `compose.yaml` starts without `BRICK_NETWORK_NAME` again: the network had an empty name, and Docker refused it with
  “invalid name: name is empty”.
- The first view and the set dialog block a slow phone for less time: they are drawn in short steps, and the browser's
  number and date formats are prepared while the data is on its way.

## [2.0.0] - 2026-12-24

Operators: read the breaking steps in [`docs/ops/UPGRADE.md`](docs/ops/UPGRADE.md#breaking-steps-per-version) before updating. Every fallback of `compat.json` stays until 3.0.0.

### Added

- Releases by SemVer: a tag `vX.Y.Z` releases the image built and signed on `main`
  under `X.Y.Z`, `X.Y` and `latest` and creates a GitHub release with this section
  (`docs/RELEASING.md`).
- Licences: `npm run lint` checks the licence of every delivered package against an allow list
  (`scripts/checks/check-licenses.js`); the account menu shows them under “Open-source licences”.
  PDF.js ships with its Apache-2.0 text.
- Demo with one command: `docker compose -f compose.demo.yaml up` (local only, without TLS).
- Undo for the CSV imports of parts, minifigures, wanted list and price alerts: the
  message after the import offers “Undo” (30 minutes, until the next import); the server
  keeps an import journal for this (migration 0270, `POST /api/v2/imports/undo`). The question before
  the import is dropped.
- Parts list by category: `GET /api/v2/parts?order=category` (also for guests of a share)
  sorts by cursor by the category name and names it in `category_label`; the view
  then offers, next to the colour jump, a jump to the category (names via the category words).

### Changed

- Performance: cursor paging (`cursor`, `next_cursor`) also for minifigures, wanted list and
  finance lists; the catalogue sync reads by stream via csv-parse, writes blocks of 5000 rows
  and swaps the table by renaming (migration 0262); pure API reads answer
  `private, no-cache` with ETag and 304; price alert run in one query; `QUERY_BUDGET=1` names
  the statements per response in `X-Query-Count`. CI: load with 50 users, Lighthouse desktop and
  phone for all main views, run-time limit of the suite (15 min), nightly mutation tests.
- Interface: the menu under the name now only shows “Account & settings”, source code and
  “Sign out”; household, shares and Android app are under “More → Account”, where “Sign out” closes the
  group. Without `APP_BASE_URL` “Generate QR code” is disabled and says why
  (`GET /settings/tls` reports `pairing_available`); the first steps have their own button for the first set.
  The tile “Minifigures” appears like “Instructions” only from one upwards, a
  gift card says “Received” instead of “Bought”, the price alert explains itself without BrickLink access
  (`bricklink_access` in a set's price history), and an empty account gets a sentence under
  “Import and export” instead of empty exports. The Android app deletes restorable items
  everywhere without asking, with “Undo”.
- Server: the data export runs once per account and at most twice at the same time on the instance
  and no longer holds a database connection while sending; the upload quota lives on the rows of the
  files (migration 0252) instead of folder scans; the start password of the first administrator lies in
  `keys/start-password/` instead of `data/`; the Brickset key goes by POST instead of in the
  address; the sign-in brake stores addresses only as an HMAC; wanted-list XML reads numeric
  entities and CDATA; roles and privileges are in `postgres/app-role.sql`; old variable names
  are in a list in `compat.json`, and `compose.yaml` no longer passes on the dead `PG_*` variables
  (UPGRADE.md, “Breaking steps per version”).

- Images: `latest` points to the newest release, no longer to the last build of `main`;
  that one is now called `edge` (UPGRADE.md, “Breaking steps per version”). The images are built
  with `SOURCE_DATE_EPOCH` from the commit (`docs/REPRODUCIBLE-BUILDS.md`).

### Fixed

- Collections with more than 5,000 different loose parts: the parts list and the parts valuation asked the database once per part. The list took half a minute or more, and the app stayed on “Loading…” on a slow server.
- Reading requests no longer wait for the disk: every transaction of a request forced a WAL flush at
  COMMIT, so a slow disk held all requests at once (migration 0280).
- Minifigures: a page looks up quantities, purchases, places and sets for the figures it shows, no
  longer for the whole collection; the query takes about a third of the time.
- First large import of loose parts or minifigures: the time for the purchases grew with the square of
  their number; 10,000 of them spent 12 s in one trigger, now 0.4 s (migration 0281).

### Security

- The web process reaches sessions and the second factor only via
  database functions (0171), row security with `FORCE` (0172), separate start bans
  (`DB_ALLOW_*`), request signing from 2027-02-01, tokens created in the browser at most 30 days, device key in the sign-in
  request, `REQUIRE_SECOND_FACTOR=all` as the default, `HSTS_PRELOAD`, rate limiting per IP in front of the
  sign-in paths, own CSP for the image proxy, ZAP run with sign-in, jobs system role without
  `BYPASSRLS`, guest page of shares only via functions (0220), web system role without any policy
  `USING (true)`: accounts, access, devices, household and jobs only via database functions, lists
  for administrators with proof in the database (0221–0225), no silent new data key,
  account gate and token lock across all web processes, only JSON bodies, CSP on Caddy's own
  responses, switched-off protective layers only with `PROTECTION_OFF_CONFIRMED`, final deletion
  always with step-up, data key as a Docker secret, CSP without `blob:`, a new share link
  ends the guest sessions of the old one (UPGRADE.md, “Breaking steps per version”).

## [1.0.0] - 2026-12-17

First version with a semantic number. From here on `package.json`, `compat.json` and
UPGRADE.md count in versions; the start page still names the build (commit), `GET /api/v2/health`
also the version (`release`).

- State: web app (collection, parts, minifigures, wanted list, prices and vouchers, household,
  shares, instructions) and Android app against `/api/v2`; operation with Docker Compose,
  signed images, own CA or Let's Encrypt, separate database roles and
  encrypted backup.
- Every fallback for an earlier version (German variable names, `ROLE=beides`,
  old session fields, bcrypt hashes, v1 secrets, duplicate contract fields …) is listed in
  `compat.json` and goes away with 2.0.0 at the latest.
- Migrations 0001–0049 are folded into `db/base.sql`; an update is supported from
  migration 0050 (UPGRADE.md, “Cut-off: migration 0050”).
- `scripts/` is ordered (`checks/`, `generate/`, `ops/`); the operating scripts run under
  `scripts/ops/…`, the old path forwards until 2.0.0.
- `.env.example` starts with the mandatory part (host, proxy in front, images; secrets and CA via
  the scripts); everything else is under “Fine-tuning”. `PG_POOL_MIN`, `PG_IDLE_MS`,
  `PG_CONN_MS`, `PG_IDLE_TX_MS` and `PG_LOCK_MS` are fixed values in the code; if still set, the
  start names them instead of aborting.
- New: `CONTRACT_SAMPLE_PERCENT` (default 1): this share of responses is checked by the server after sending
  against the contract, counting deviations (`contract_response_mismatch_total`). Log lines that
  `app_logs` no longer takes under load are counted by `app_logs_dropped_total`.

## Most recent version

- Account → Passkeys: “Passkey only” switches off the password for sign-in and confirmation as long as
  a passkey is set up (migration 0164). The Android app then shows, at sign-in with a
  password, the code prompt and the server's message; signing in works there with a passkey.
- **Operators:** `REQUIRE_SECOND_FACTOR=all` in `.env` requires a code generator (or “Passkey only”)
  from every account before the application opens; the default stays `admins`.
- `scripts/ops/setup-secrets.sh` asks on a new installation whether the data key should be created as a
  Docker secret (`DATA_KEY_SECRET=yes`), takes over an existing one byte for byte and
  enters `COMPOSE_FILE` into `.env`. README and UPGRADE.md explicitly say to exclude `keys/` and
  `secrets/` from folder backups. Existing installations do not change.
- Catalogue and set info: a set that came into the catalogue only through another account's recording
  (not in the Rebrickable CSV) no longer appears for other accounts in `/sets/info`, catalogue list,
  year distribution and catalogue detail.
- Sign-in: “known” (exemption from the account and address brake, priority under load) now means the
  browser that has already signed in (device cookie), no longer the address. A stranger behind
  the same router or proxy thus hits the account's brake. Every browser loses the priority
  once until the next sign-in.
- Registration: the mail “User name already taken” goes out at most ten times per hour server-wide;
  above that it silently stays out. The brake per target address counts `name+tag@` like `name@`.
- **Operators:** a process with `ROLE=both` or without `ROLE` no longer starts in production; the image
  no longer sets a role. `compose.yaml` sets `ROLE` per service and needs nothing. Own
  Compose files set `ROLE: web`/`ROLE: jobs`, a deliberate single process
  `ROLE_COMBINED_CONFIRMED=1`. `STRICT_ROLE` is dropped (UPGRADE.md, “Combined process”).
- Server administration is now called `#/verwaltung` in the address; old bookmarks to `#/einstellungen`
  still lead there.
- “More” shows prices and vouchers as well as stock and tools, price alerts and trash first;
  account, household and Android app are in the menu under the name.
- Set detail: “Prices” (price alert, price history) and “Instructions” can be collapsed; the
  price alert says on saving what applies.
- Recording a set: if the server cannot check a number, the hint names the reason (Rebrickable
  key missing, request limit, no connection); administrators can enter the key directly.
- The web app has a manifest with app icons and can be put on the home screen; missing
  files answer with 404 instead of the start page.
- Import and export also reads BrickLink wanted lists (XML); the import log shows success and
  errors with an icon instead of only with colour; plurals instead of “set(s)”; on the phone iOS no longer zooms
  into input fields; the date under the purchase date is in the app language.
- New base images (PostgreSQL, Caddy, Node) are now checked daily by Dependabot. Such a PR is
  merged automatically as soon as all checks are green; afterwards CI and the image build start by themselves.
  The approval `docker-hub` stays manual.
- Caddy: `klauspost/compress` to 1.20.5 (CVE-2026-116591, HIGH).
- A part recorded by hand or via CSV with its BrickLink number ends up under the
  Rebrickable number and gets name and image from the catalogue. Migration 0152 converts existing manual parts
  once if the mapping is unambiguous.
- The bar “No connection …” is at the very top of the window; header and bar move below it.
  Previously it stayed in the middle of the page while scrolling as soon as the header moved away (large zoom).
- The start (`daten-rechte`) now also corrects foreign owners under `vouchers/` and `uploads/`,
  not only for images and instructions. Previously, for example, “Catch up after the start” failed with
  `EACCES … vouchers/…pdf`.
- The jump bars in account, background work and settings scroll with the page instead of
  sticking to the top and lying over the text while scrolling.
- An empty image file (aborted download) counts as missing: the set image comes via the
  image proxy and is fetched again by the image job, instead of reporting `[image-guard] 0 bytes read`
  on every call.
- `BRICK_HOST` is only needed with Caddy; with `CADDY_ENABLED=0` Compose starts without the value.
- All settings go through `.env`; `compose.yaml` stays as delivered. Newly passed on
  are among others `IMG_USER_AGENT`, `TZ`, `ACQUISITION_TIME_ZONE`, session and
  token deadlines, HSTS, `PG_*` and the folders `APP_DATA_DIR`, `PG_DATA_DIR`, `SECRETS_DIR`,
  `CADDY_DIR`. The names in `.env.example` are English (`UPSTREAM_PROXY`,
  `CA_WITHOUT_NAME_CONSTRAINTS`, `BACKUP_AGE_RECIPIENTS` …); the German ones remain valid
  (UPGRADE.md, “All settings in `.env`”).
- Operation behind an own proxy without Caddy: `CADDY_ENABLED=0`, plus `BRICK_NETWORK_NAME`,
  `BRICK_SUBNET` and `PROXY_IP` in `.env` (README.md, “Own proxy instead of Caddy”).
- App sign-ins now only send the new device's mail “New sign-in”, not additionally
  “New app access”. Sending the device notices every 2 minutes no longer leaves a
  row in the job log on success; errors stay visible.
- Mail “New sign-in” when a new device signs in (browser without a known
  device cookie `__Host-device`, every new app token except a renewal), with “That was not
  me – lock account”. The database creates the notice (migration 0151), the service `jobs`
  sends at most one mail per account and hour; the web process cannot suppress it.
  Without a mail server it is in the administration log (UPGRADE.md, “This version”).
- Revealing vouchers (PIN, PDF, export) requires a proof once (passkey, password or
  second factor) and then stays open for 5 minutes without a voucher step, at most 30 minutes. The
  first reveal per access sends a notice mail. App access without a device key gets
  the same dialog instead of only the screen lock.
- Image proxy: CDN fetches wait per account in a queue (six at a time, newest first)
  instead of aborting with 429 after 240 per minute; default `IMAGE_FETCHES_PER_MINUTE` now 1200,
  `Retry-After` in seconds. Whoever drops out of the full queue gets 503 with `Retry-After: 2`.
- Data key in `./keys/data-key` (folder configurable with `DATA_KEY_DIR`) instead of
  `./schluessel/datenschluessel`; the service `schluessel` takes over the old names and creates
  no new key as long as `./data` contains data (UPGRADE.md#schluessel-ordner).
- PostgreSQL comes as a separate, signed image with the role script
  (`POSTGRES_IMAGE`); after the migrations the service `db-grants` sets up the privileges.
- `db/base.sql` reaches up to migration 0151.
- Log line with English keys (`time`, `level`, `context`).
- `Idempotency-Key` is valid for 72 hours, longer than the app retries.
- A start ban (superuser, row security bypassed) appears as a message of its own,
  without the hint about the connection data.
- The web CI checks the suite in six parallel parts.

[Unreleased]: https://github.com/addict85/BrickInventory/compare/v2.2.0...HEAD
[2.2.0]: https://github.com/addict85/BrickInventory/compare/v2.1.0...v2.2.0
[2.1.0]: https://github.com/addict85/BrickInventory/compare/v2.0.0...v2.1.0
[2.0.0]: https://github.com/addict85/BrickInventory/compare/v1.0.0...v2.0.0
[1.0.0]: https://github.com/addict85/BrickInventory/commits/v1.0.0
