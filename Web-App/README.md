# BrickInventory Manager — Web-App

*[Deutsch](README.de.md) · English*

The server and the web interface. What the app can do, how the repository
is structured and the quick start are described in the
[README in the root folder](../README.md); this page covers operation in detail:
Compose, HTTPS, variables, backup, development and tests. Where things belong in the code:
[`docs/architecture.md`](docs/architecture.md); the path of a first change:
[`docs/first-change.md`](docs/first-change.md).

## Docker (recommended)

What every service in `compose.yaml` does and why: [`docs/ops/COMPOSE.md`](docs/ops/COMPOSE.md).

In the folder with `compose.yaml`, step by step:

```bash
cp .env.example .env
echo BRICK_HOST=nas.example.lan >> .env   # name or IP address of the server
echo UPSTREAM_PROXY=none >> .env         # or the address of a proxy in front (README, “Proxy in front of Caddy”)
sh scripts/ops/setup-secrets.sh      # session secret and DB passwords into ./secrets/, and the data key
sudo sh scripts/ops/setup-ca.sh          # own CA that is valid only for BRICK_HOST (see below)
sh scripts/ops/check-image.sh               # verify signature, image as digest in .env, pull
docker compose up -d
docker compose exec app cat /app/keys/start-password/admin.txt   # initial password of admin
```

Afterwards at `https://<BRICK_HOST>` (port 80 redirects to HTTPS). What this
creates and why:

1. **`.env`** needs `BRICK_HOST`: the name or IP address under
   which devices reach the server (a name for passkeys), and
   `UPSTREAM_PROXY`: `none` or the address of a proxy in front of Caddy
   (section “Proxy in front of Caddy”). All other variables have defaults
   (`.env.example`).
2. **`./secrets/`** (folder 700) holds the session secret and passwords as
   files; `compose.yaml` mounts them as Docker secrets under `/run/secrets/`,
   so `docker inspect` does not show them. They do not belong in `.env`.
3. **`./caddy/ca/`** holds the own CA (section below). Without it
   Caddy starts only with `BRICK_TLS=acme` (public name, Let's Encrypt) or the
   explicit switch `CA_WITHOUT_NAME_CONSTRAINTS=yes` ([UPGRADE.md#ca-einrichten](docs/ops/UPGRADE.md#ca-einrichten)). The app itself publishes no port.
4. **The image** `addict85/brickinventory` is used for `app`, `jobs`, `keys`,
   `data-permissions` and `migration`. `scripts/ops/check-image.sh` verifies with `cosign verify` the
   signature of the tag (`BRICK_TAG`, default `latest`), enters the checked
   digest as `BRICK_IMAGE` into `.env` and pulls it; without `BRICK_IMAGE`
   compose does not start. It uses cosign if installed, otherwise its container image ([UPGRADE.md#image-digest](docs/ops/UPGRADE.md#image-digest)). Likewise it checks `addict85/brickinventory-caddy` and enters
   it as `CADDY_IMAGE` ([UPGRADE.md#caddy-image](docs/ops/UPGRADE.md#caddy-image)), plus `addict85/brickinventory-postgres`
   (PostgreSQL with the role script) as `POSTGRES_IMAGE`. Whoever builds themselves sets
   `BRICK_IMAGE=brickinventory:lokal`, `CADDY_IMAGE=brickinventory-caddy:lokal`
   and `POSTGRES_IMAGE=brickinventory-postgres:lokal` and uses
   `docker compose up -d --build`.
5. **The account `admin`** receives at the very first start a random password in
   `keys/start-password/admin.txt` (readable only by the service and next to the data key,
   so never in the backup of `data/`; the last command above shows it), which must be changed at the
   first sign-in; the file disappears afterwards. The first start is done by the service `migration`; its log
   (`docker compose logs migration`) names only the path, not the password.

**Update:** read [`UPGRADE.md`](docs/ops/UPGRADE.md#update) first; it fetches the files of the new release, then the
images. **Remove everything:** [`UNINSTALL.md`](docs/ops/UNINSTALL.md).

### HTTPS with an own CA (Caddy)

Caddy stands in front of the app (`compose.yaml`, `Caddyfile`). It does TLS with an
own, local CA (`tls internal`) for `BRICK_HOST` and forwards to the app;
the app itself no longer publishes a port. Caddy comes from
`Dockerfile.caddy` (official base by digest, Go modules updated),
built and signed like the app image (`CADDY_IMAGE`,
[UPGRADE.md#caddy-image](docs/ops/UPGRADE.md#caddy-image)); building it yourself takes a few minutes. The CA lies under
`./caddy/data/` — back it up too. The app container only sees the public
root certificate of it (volume `ca-root`), never the key of the CA.

So that browsers and phones trust the certificate, the
**root certificate** goes onto every device once: it is at
`https://<BRICK_HOST>/ca.crt`, only via HTTPS: confirm the browser's
certificate warning once. Because the device does not yet trust this connection,
the file may have been swapped on the way; **before installing, compare the
SHA-256 fingerprint on the device with the one on the server**
(`docker compose logs caddy | grep Fingerabdruck` or the output of
`scripts/ops/setup-ca.sh`). It is also shown in the settings under “Security”; the
Android app does not need this: it pins the fingerprint from the QR code and
trusts the root without a system-wide installation. Step by
step: `UPGRADE.md#wurzelzertifikat`.

**The risk of the root and the constrained CA.** An installed
root certificate applies on the device to every address it does not
explicitly exclude. Caddy's own CA excludes nothing: whoever gets its
key from `./caddy/data/` or a backup of it issues
certificates for bank and mail that every device with this root
trusts. Therefore run `sudo sh scripts/ops/setup-ca.sh` before the first start: it creates
under `./caddy/ca/` a root that is valid only for `BRICK_HOST` (name
constraints; with a name, IP addresses are excluded entirely), and an
intermediate (around ten years) with which Caddy signs. The script discards the
root's key; whoever wants to keep it gives a location outside the server with
`sudo ROOT_KEY_TARGET=/media/usb/wurzel.key sh scripts/ops/setup-ca.sh`.
Only the key of the intermediate then lies on the server
(`./caddy/ca/intermediate.key`, treat it like a password); it too is only good
for `BRICK_HOST`. Without `./caddy/ca/` Caddy does not start — except with
`BRICK_TLS=acme` (a public name, certificate from Let's Encrypt, no
own root on the devices) or explicitly with
`CA_WITHOUT_NAME_CONSTRAINTS=yes` (Caddy's unconstrained CA). Switching an existing installation:
[UPGRADE.md#ca-einrichten](docs/ops/UPGRADE.md#ca-einrichten).

### Proxy in front of Caddy

The chain is **client → (own proxy) → Caddy → app**. The app believes
`X-Forwarded-For` only from Caddy (`TRUST_PROXY`, fixed address `172.28.73.10`);
Caddy passes it exactly one address: that of the client, as Caddy sees it.
If there is a further proxy in front, such as **Nginx Proxy Manager**, Caddy
without further configuration only sees its address. Then all clients share one
address: failed attempts of a stranger lock everyone out, registration and
“Forgot password” are throttled for all of them together.

Therefore `UPSTREAM_PROXY` in `.env` is mandatory; without it
Caddy does not start and says what is missing. Two options:

```
UPSTREAM_PROXY=none            # Caddy is directly reachable (ports 80/443)
UPSTREAM_PROXY=172.28.73.20    # address of the proxy in front, as Caddy sees it
```

Several addresses are separated by spaces. With an address, Caddy believes `X-Forwarded-For` only from it and reads it from the right; a
client cannot prepend an address. `TRUST_PROXY` stays as it is.
Safest is to attach the proxy with a fixed address to the network `brickinventory-net`
(`ipv4_address`, like Caddy) and forward to `https://caddy:443`. If it runs
on another computer, use its fixed LAN address. **Never** enter the
Docker gateway (`172.x.0.1`) or a whole network: clients themselves also come in via the gateway
and could give themselves any address. Networks
of more than 8 addresses (wider than `/29`, IPv6 `/120`) are accepted by Caddy only with
`PROXY_NETWORK_CONFIRMED=1` in `.env`. The
proxy must set `X-Forwarded-For` (the default for Nginx Proxy Manager).

If over one hour at least 300 requests all arrive with the same
client address, the app reports in the log `[sicherheit] Seit … Minuten
kommen alle … Anfragen … mit derselben Client-Adresse` (since … minutes all … requests come with the same client address) — usually exactly this case
(for instance `none` entered although a proxy is in front). Administrators see
the same hint under **Background work**. Whoever has already signed in from a device
is not locked out by failed attempts of strangers via the same address.

<a id="eigener-proxy"></a>
### Own proxy instead of Caddy

If an own proxy (Nginx Proxy Manager, Traefik …) takes over HTTPS,
Caddy is not needed. Everything is in `.env`; `compose.yaml` stays unchanged:

```
CADDY_ENABLED=0                        # Caddy and caddy-permissions do not start
BRICK_NETWORK_NAME=brickinventory-net  # fixed network name that the proxy joins
PROXY_IP=172.28.73.10                  # fixed address of the proxy in this network
APP_BASE_URL=https://lego.example.org  # the address under which the proxy serves the app
```

The proxy joins the network with exactly this address and forwards to
`http://app-brickinventory:3000`; it must set `X-Forwarded-For` and
`X-Forwarded-Proto` (the default for Nginx Proxy Manager). The app believes
only this address (`TRUST_PROXY` follows `PROXY_IP`). In the proxy's Compose file:

```yaml
services:
  web-proxy:
    networks:
      brickinventory-net:
        ipv4_address: 172.28.73.10
networks:
  brickinventory-net:
    external: true
```

If the proxy runs in the same Compose project, the `networks:` block at the bottom is not needed.
If the range `172.28.73.0/24` overlaps with another network,
`BRICK_SUBNET` sets a different one and `PROXY_IP` an address in it. Without Caddy there is
no own CA and no `/ca.crt`; the certificate comes from the proxy.

### Without HTTPS (deliberate exception)

Whoever wants to run without TLS (for instance to try it out on `localhost`) publishes the app's port in an own
file `compose.override.yaml` next to `compose.yaml` (Compose reads both; the original stays unchanged):

```yaml
services:
  app:
    ports:
      - "127.0.0.1:3000:3000"
```

and sets in `.env`
`COOKIE_SECURE=0`, `PROTECTION_OFF_CONFIRMED=COOKIE_SECURE` and
`APP_BASE_URL=http://…`. Without the confirmation production refuses to start;
with it every start names the exception in the log (UPGRADE.md#schutz-aus).
Whoever also switches off HSTS (`HSTS_MAX_AGE=0`) names `HSTS_MAX_AGE` as well.
Password, session and app token then go readable through the network; passkeys are then
not available. Browsers then reach the server only under the name from
`APP_BASE_URL` (or `localhost`); another name or the bare IP address
gets 421 (UPGRADE.md#startpruefungen).

### Adjusting paths

In `.env`; `compose.yaml` never has to be edited:

```bash
APP_DATA_DIR=/mnt/data          # own data path — also contains all images
PG_DATA_DIR=/mnt/pgdata18       # database
```

The other folders have variables too (`CADDY_DIR`, `SECRETS_DIR`, `DATA_KEY_DIR`; `.env.example`). Move existing
files there before the next start.

Images need **no separate volume**: they lie under `data/images/`
(sets in `data/images/sets/`, parts in `data/images/parts/`, minifigures in
`data/images/minifigs/`), thumbnails
next to them in each case: `<name>_thumb.jpg` (200 px, JPEG or PNG, for older apps and as a
fallback) as well as `<name>_thumb.webp` and `<name>_thumb-400.webp` (200 and 400 px, which
the browser chooses depending on the screen). Missing WebP variants are generated by the server at the
first request. A backup of `data/` therefore captures everything.

### Database passwords
`scripts/ops/setup-secrets.sh` creates one file each in `./secrets/`:
`db_password` (superuser `brickinventory`, only `postgres`, `db-roles` and `db-grants`),
`db_app_password` (runtime role `brickinventory_app`, with which the app
connects: only read and write rows, and account rows only with the session
or token of the account), `db_jobs_password` (jobs role
`brickinventory_jobs`, only in the service `jobs`: like the runtime role, but may
run jobs on behalf of an account), `db_migration_password`
(migration role `brickinventory_migration`, owner of database and
tables, only in the service `migration`), `db_system_password` (system role
`brickinventory_system`: the same privileges as the runtime role, but past
row security; no service uses it, only repairs with `psql`),
`db_system_web_password` (web system role for sign-in and administration in the service
`app`), `db_system_jobs_password` (jobs system role for work across accounts
in the service `jobs`, without `BYPASSRLS`), `session_secret` and the one of the read role.
Existing files stay; missing ones are taken over from an old `.env`
(`DB_PASSWORD`, `DB_APP_PASSWORD`, `SESSION_SECRET`) or
generated randomly. An **existing** database keeps its password from the
first start: if `./pgdata18` already exists and there is no `DB_PASSWORD` in
`.env`, the script aborts instead of generating a mismatching one. `db-roles`
sets the passwords of the runtime, jobs, system and migration roles anew at every
`docker compose up`; to change one it is enough to replace the file.

If the database still runs with the old example password `brickinventory_secret`,
the server refuses to start in production. Change it: `docker compose exec
postgres psql -U brickinventory -c "ALTER USER brickinventory PASSWORD
'new-password'"`, then write the value into `secrets/db_password`
(`printf %s 'new-password' > secrets/db_password`) and run `docker compose up
-d`.

### Web and job process
`compose.yaml` starts two services from the same build: `app` (`ROLE: web`)
answers requests, `jobs` (`ROLE: jobs`) works through the background work
— prices, instructions, images, PDF, imports, catalogue sync, clean-up.
All of it is stored as a job in the table `jobs`, the schedules too;
“Monitoring → Background work” shows them including errors and lets you
cancel, retry or bring them forward. Without `ROLE` (or with `ROLE=both`)
one process would take over both; in production the start refuses that, because the same
process would answer requests and hold the jobs and system roles of the database. Whoever
deliberately runs a single process (`npm start`) sets
`ROLE_COMBINED_CONFIRMED=1`. An own Compose file with separate services sets
`ROLE: web` on the web service and `ROLE: jobs` on the job service. `npm run dev` starts
combined without confirmation. An update from a version with a
cluster is described in UPGRADE.md#mehrere-web-prozesse.

Several `app` processes on the same database are allowed (for example
`docker compose up --scale app=2` behind a load balancer): request budget,
PDF tickets and sign-in brakes count in PostgreSQL, caches are cleared
via `LISTEN/NOTIFY` in all processes (UPGRADE.md#mehrere-web-prozesse).

### Metrics and log
Every process counts in the Prometheus text format: HTTP responses per route pattern
and status including duration (`http_requests_total`, `http_request_duration_seconds`),
job runs and queue (`jobs_runs_total`, `job_duration_seconds`,
`jobs_queue`, `jobs_heartbeat_age_seconds`), connection pools
(`db_pool_connections`) and requests to Rebrickable, BrickLink, Brick Owl, Brickset, ECB …
(`external_requests_total`, `external_request_duration_seconds`). Names, types and labels: [`docs/ops/METRICS.md`](docs/ops/METRICS.md).

- `app` serves them under `/metrics`. Caddy does not expose the path to the outside
  (404). Without `METRICS_TOKEN` it only answers a call from the same machine
  without a proxy, with a token only with `Authorization: Bearer <token>` – this is how a
  Prometheus in the Docker network queries `http://app:3000/metrics`.
- `jobs` has no HTTP server; with `METRICS_PORT` (e.g. 9464) it opens only
  `/metrics` on it, with the same rules.

The log is one JSON line per message (`time`, `level`, `message`,
`pid`, `rid`, `context`) on stdout/stderr, in addition in `app_logs` for
“Monitoring → Log”. `rid` is the identifier of the request: Caddy sets
`X-Request-Id`, the app takes it over (otherwise its own), sends it back in every
response and names it in error responses as `request_id`. A
line break in a message becomes `⏎`: one message stays one entry.

### Adjusting the DB pool size
Normally **not necessary**: a process holds at most 15 connections across all its connection pools
(`DEFAULT_POOL` in `db/database.ts`). It has one pool per
database role it uses (runtime, system and system web role; without separate roles they
share one). Every system role gets a fifth of it (at least 2), the runtime role the
rest (`poolShares()`): with 15 and two system roles 9 + 3 + 3. With `app` and `jobs` that is
at most 30 connections. Whoever needs more or fewer, for example with a small
`max_connections`, sets the value in `.env`; `compose.yaml` passes it on to `app` and `jobs`:
```bash
PG_POOL_MAX=40   # maximum per process, across all pools
```

## Starting manually (without Compose)

```bash
npm ci --ignore-scripts && npm rebuild esbuild   # exactly the lockfile, install scripts only for esbuild
npm run build      # .ts → dist/, interface → dist/public/ (pages, bundle, copies from public/)
npm start          # → node dist/server.js, NODE_ENV=production
# → http://localhost:3000  (PostgreSQL must run separately)
```

Like production, `npm start` requires `SESSION_SECRET` (at least 32 characters),
`APP_BASE_URL` and a database. The connection comes from `DATABASE_URL`
or from `PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD`, `PGDATABASE`; without either
the host is `postgres`, which only exists in the Compose network.

### External database
A database on another machine (a host name with a dot or an IP address other than loopback) must
be reached over TLS with a checked certificate. Otherwise the start warns with `[database]`, and in
production it refuses to start unless `PROTECTION_OFF_CONFIRMED` names `PGSSLMODE`.
```bash
PGSSLMODE=verify-full          # or ?sslmode=verify-full in DATABASE_URL
# Certificate from an own CA: name the file in the URL …
DATABASE_URL='postgres://bim:secret@db.example.net:5432/bim?sslmode=verify-full&sslrootcert=/etc/ssl/db-ca.pem'
# … or trust it for the whole Node process
NODE_EXTRA_CA_CERTS=/etc/ssl/db-ca.pem
```
`verify-ca` is accepted too, but checks only the CA, not the host name. The roles and grants come
from `postgres/app-role.sh`, run once as superuser against the external database (see
“Database passwords”).

## Developing locally

```bash
# PostgreSQL 18 locally (own installation or a container with a published port)
export DATABASE_URL=postgres://bim:geheim@127.0.0.1:5432/bim
npm ci --ignore-scripts && npm rebuild esbuild
npm run dev        # builds the bundle, starts the server with tsx watch (NODE_ENV=development)
# → http://localhost:3000, account `admin`: password from ADMIN_PASSWORD or in keys/start-password/admin.txt
```

Without `npm run dev` it also works built: `npm run build`, then
`NODE_ENV=development node dist/server.js`. In development
`SESSION_SECRET` and `APP_BASE_URL` are not mandatory.

<a id="demo-mit-beispieldaten"></a>
### Demo with sample data

For a review or a demonstration one command starts the server with three ready-made accounts:

```bash
# A PostgreSQL user who may create databases, e.g.:
docker run -d --name bim-demo-pg -e POSTGRES_PASSWORD=demo -p 5432:5432 postgres:18-alpine
DEMO_DATABASE_URL=postgres://postgres:demo@127.0.0.1:5432/postgres npm run demo
# Options: npm run demo -- --port=3001 --keep
```

`scripts/ops/demo.js` creates the database `brickinventory_demo` afresh, runs the migrations,
builds `dist/` if needed and starts `dist/server.js` with `NODE_ENV=development`. The
console then shows the accounts (all with the password `Demo-Passwort-2026`):

| Account | Content |
|---|---|
| `demo` | 300 invented sets (numbers 91xxx/92xxx) with purchase price, storage location and one year of price history |
| `leer` | empty account (first impression, empty states) |
| `admin` | administrator with a second factor; TOTP secret, `otpauth://` address and a recovery code are printed |

Ctrl+C ends the server and deletes the database (with `--keep` it stays). Instead of
`DEMO_DATABASE_URL`, `TEST_DATABASE_URL` is enough. With `NODE_ENV=production` the script refuses
to start. Without internet, background runs (instructions, exchange rates) report fetch errors in the
log; the interface is not affected.

## Development

```bash
npm run dev             # tsx watch, builds the frontend bundle itself
npm run typecheck       # server; :frontend interface, :tests tests
npm run lint            # Biome with the rules in biome.json and biome/*.grit
npm run format:check    # Biome: files that are not formatted
npm run deps            # dependency-cruiser: layers and imports (.dependency-cruiser.cjs)
npm test                # see “Tests”
npm run check-contract  # contract against a running server (BASE_URL), only by hand
```

Lint, format and type checks are green without findings; every finding is red. `npm run deps`
knows no import edges between views: views talk via `events.js` and
`view-hooks.js`, and whatever is shared is a building block.

**Versions.** What counts is what is delivered and checked in the CI:

| | Image (`Dockerfile`, `compose.yaml`) | CI (`web-ci.yml`) | local |
|---|---|---|---|
| Node | 26 | 26 | `.nvmrc` names 26 (`nvm use`) |
| PostgreSQL | 18 | 18 (service), `pg_dump` 18 | 16 also runs; `db-role-db` needs `psql` 15 or later, `backup-restore-db` a `pg_dump` of the server's major version |

A local run with an older version (for example Node 22, PostgreSQL 16) is
a plausibility check; a difference between the major versions only shows up
in the CI. `.github/scripts/release-guard.js` keeps Dockerfile, CI, `.nvmrc` and
`@types/node` on the same Node major version.

**Version number.** `package.json` carries the version of the last release and `"private": true`: the
package is not published anywhere, and the version of a build does not come from there. At build time `scripts/version.js` takes
`APP_VERSION` (CI, build argument in the `Dockerfile`), otherwise `git describe`, and writes it to
`dist/version.json`; the server reports that one.

The server only serves `dist/public/`, the output of the interface build: the pages from
`views/`, the bundle `js/app.bundle.js` with its chunks and copies of all files from `public/`.
`public/` itself is only a source. After changes to `public/` (CSS too) or `views/`,
`npm run build:frontend` must therefore run. `dist/` is not in git: `npm run build`,
`npm run dev`, `npm test` and the Docker build create it, and a single
`node --test test/<file>` builds it itself if it is missing or older than the sources.

## Backup

```bash
./scripts/ops/backup.sh            # pg_dump + data/ to ./backups, encrypted with age
```
Backups are **always encrypted**: the public age keys of the
recipients are in `./backup-recipients.txt` (one per line); the private
key lies on another computer and is only needed for restoring
(`BACKUP_AGE_IDENTITY=… ./scripts/ops/restore.sh …`). Without recipients
the script backs up nothing, except with an explicit `BACKUP_PLAINTEXT=yes`.
Setup: UPGRADE.md#backup-empfaenger.
A file-copy backup of `pgdata/` while PostgreSQL is running is **worthless**.

**Back up regularly** — the server does not do it by itself. An entry in
the machine's crontab (`crontab -e`), daily at 3:10:
```
10 3 * * * cd /opt/brickinventory && ./scripts/ops/backup.sh >> backups/backup.log 2>&1
```
The script itself removes backups older than `BACKUP_KEEP_DAYS` (default 30).

**Try restoring once** while nothing has happened —
otherwise you only notice a backup that cannot be restored in an
emergency: `./scripts/ops/restore.sh <db_….sql.gz> <data_….tar.gz>` on a
test installation (own directory, own `compose.yaml`), then
sign in and look through a collection.

**A restore signs everyone out.** The backup still holds app tokens, guest sessions, invitations and announced
administrator takeovers that were revoked or cancelled since; `restore.sh` ends all of them while loading. Only
for a plain move to another machine, with nothing happening in between, `--keep-access` as the first argument
keeps them. Passwords, second factors, passkeys, roles and guest shares are as on the day of the backup, also
where someone changed or revoked them since; the script lists this at the end. After a break-in, set new
passwords for all accounts.

Dump and `data/` archive are created one after the other, not at the same moment.
Whoever uploads an image or instructions during the backup finds after
restoring at worst a file without an entry or an
entry without a file; the collection itself is not affected. Backed up at
night, this practically does not happen.

**Backups are secrets.** API keys, SMTP password,
voucher numbers and PINs and the secrets of the second factor lie encrypted in the
dump; the key for them is in `keys/data-key` (folder `DATA_KEY_DIR`; older installations: `schluessel/datenschluessel` or `data/.datenschluessel`, see UPGRADE.md#schluessel-ordner; or in `DATA_KEY`).
**Back up this file too, but separately from the dump** — without it the
values can no longer be read after a restore and must be entered again;
accounts with a second factor then can no longer get in. `backup.sh`
therefore leaves it out of the `data/` archive and stores it only with
`BACKUP_KEY_TARGET=/other/place` (formerly `BACKUP_SCHLUESSEL_ZIEL`) there (for example a USB stick or a
drive other than the one of the backups); without the setting it reports on every
run that the key is missing. `restore.sh` asks before it restarts without
`keys/data-key`. The password hashes are in the dump nevertheless. `backup.sh` therefore creates the files readable only by the
owner (`umask 077`) and warns if the target directory is open to
others.

**`keys/` and `secrets/` do not belong in the same backup as dump and `data/`.**
Whoever backs up the whole installation folder (rsync, NAS snapshot, cloud folder)
excludes both folders there — for example `rsync -a --exclude keys/ --exclude secrets/ …` —
and keeps the data key once separately (USB stick, password manager, printout
in a safe). Otherwise a stolen backup contains, next to the encrypted values,
also the key for them. The data key is the Docker secret `data_key`
(UPGRADE.md#datenschluessel-secret): on new installations `secrets/data_key`,
on older ones `keys/data-key` (`DATA_KEY_SECRET_FILE` in `.env`).

### Automatic copy before an update

If an update brings new migrations, the server first copies all
tables with user data (`users`, every table with `user_id` and every one with a foreign key to `users`, such as the household links) into a
separate schema `pre_migration_<date time>` (before December 2026: `vor_migration_…`) of the same database. The three
most recent stay, none longer than 30 days; a deleted account also disappears
from them, and `backup.sh` does not take them along. This does not replace `backup.sh` — catalogue and images are missing
from it — but a failed update can be undone with it:

```bash
docker compose exec postgres psql -U brickinventory -c '\dn *_migration_*'
# restore one table, e.g. the set acquisitions:
docker compose exec postgres psql -U brickinventory -c "
  BEGIN;
  DELETE FROM set_acquisitions;
  INSERT INTO set_acquisitions SELECT * FROM pre_migration_20261027190312345.set_acquisitions;
  COMMIT;"
```

If the migration changed columns of the table, name the columns
explicitly in the `INSERT` (`INSERT INTO t (a, b) SELECT a, b FROM …`).

## Deleting manually recorded parts

Clean-up after an import that went wrong — two statements, no script:

```bash
docker exec -i db-brickinventory psql -U brickinventory -d brickinventory <<'SQL'
BEGIN;
-- 1. The purchase price acquisitions FIRST. part_acquisitions has no column
--    source; which acquisition belongs to a MANUALLY recorded item is
--    only told by the stock row. If that is gone first, the purchase prices
--    stay behind and keep counting in the finance totals.
DELETE FROM part_acquisitions a
 WHERE EXISTS (SELECT 1 FROM parts p
                WHERE p.user_id = a.user_id AND p.part_number = a.part_number
                  AND COALESCE(p.color_id, 0) = COALESCE(a.color_id, 0)
                  AND p.source = 'manual'
                  AND p.part_number NOT IN ('31000', '31001'));
-- 2. Then the stock rows. `source = 'manual'` is the entry ticket:
--    parts FROM sets hang on the set and disappear with it.
DELETE FROM parts
 WHERE source = 'manual' AND part_number NOT IN ('31000', '31001');
COMMIT;
SQL
```
The numbers in the two `NOT IN` lists are **kept**. Run
`./scripts/ops/backup.sh` first — deleting cannot be undone; to look first,
run `BEGIN;` … `ROLLBACK;` instead of `COMMIT;`, the row counts still
appear.

The catalogues are not touched (`part_catalog`, `part_color_catalog`,
`bl_zuordnung`, price cache and history): they apply to all accounts and to
set parts, and every row in them once cost an API request.

A note on comparing: the statements check the **Rebrickable** number.
The tile shows the BrickLink number if it differs — whoever reads “31000” from
a tile whose part is internally called `3002` must enter `3002`
(`SELECT rb_id, bl_id FROM bl_zuordnung WHERE art='part'` shows the
differences).

## Looking at the database

There is no longer a tool in the browser (pgweb ran on Debian 11 without
maintenance). For looking things up, use `psql` in the Postgres container, preferably as the
read role `brickinventory_lesen`: only `SELECT`, without password hashes, tokens,
sessions, keys of the second factor and setting values.

```bash
PGWEB=ja sh scripts/ops/setup-secrets.sh   # once: password of the read role
docker compose up -d db-roles                    # sets it
docker compose exec postgres psql -h 127.0.0.1 -U brickinventory_lesen -d brickinventory
```

The password is in `./secrets/pgweb_db_password` (the name dates from
the pgweb era). What the read role sees is listed as an allow list per table in
`postgres/app-role.sql` (`read_columns`). Repairs to rows are done with
`psql` as `brickinventory_system` (the runtime role sees account rows only with
the session or token of the account), to the schema only as `brickinventory_migration`.

## Recommended environment variables

| Variable | Effect |
|---|---|
| `APP_BASE_URL` | The address under which the server is reachable from **outside** (e.g. `https://lego.example.org`). It is part of the links in the emails and of the **QR code for linking the app**. Without it **no links go out by mail** (the address is never derived from the host header — a forged one would otherwise receive the reset link), “Forgot password” answers 503; the QR code is **not even generated** — it would otherwise carry the address from the browser bar, and the app would never find the server again outside the home network. If it is set, the app answers only under this name (otherwise 421; exempt are `localhost`, app tokens, `/ca.crt` and the health paths). |
| `ROLE_COMBINED_CONFIRMED` | Only `1`: allows in production a process with `ROLE=both` (also without `ROLE`) that takes over requests and background work at the same time; without it the start refuses with `[start] ROLE=both`. `compose.yaml` separates `web` and `jobs` and does not need it. |
| `SERVICE_WORKER` | Default `1`: the installed web app starts without a network from a copy of the start page (service worker `/sw.js`: start page and stamped files; plus the collection lists network-first as a copy, so that an open app keeps showing them offline — never tokens, vouchers, settings, accounts, shares or images; the copy disappears at every sign-in and sign-out). `0` is the emergency switch: `/sw.js` then delivers a worker that clears its storage and unregisters, and the page unregisters an installed one. |
| `APP_BASE_URL_MISSING_OK` | Only `1`: in production (`NODE_ENV=production`) the web process otherwise does not start without `APP_BASE_URL`, because the host filter would be missing. `compose.yaml` always sets `APP_BASE_URL`. |
| `TRUST_PROXY` | Whom the server believes `X-Forwarded-For`/`-Proto` — only **explicitly named** addresses. `compose.yaml` sets the fixed address of Caddy (`172.28.73.10`). Without a value (outside Compose) **only loopback** (`127.0.0.0/8`, `::1`). If a proxy is in front, enter its **fixed** address: in the Compose network `brickinventory-net` (`172.28.73.0/24`) e.g. `172.28.73.10` via `ipv4_address`, on another computer e.g. `192.168.1.5`. Several separated by commas; networks only up to 8 addresses (IPv4 from `/29`, IPv6 from `/120`), wider ones up to `/16` or `/64` only with `PROXY_NETWORK_CONFIRMED=1` (also applies to `UPSTREAM_PROXY`). `false` switches it off completely. `docker`, `true` and hop counts refuse the start: with them every container or client in the network could state its own sender address and bypass the sign-in lock. |
| `UPSTREAM_PROXY` | Mandatory with `compose.yaml`, only for Caddy: `none` (Caddy directly reachable, believes no `X-Forwarded-For`) or the address(es) of a proxy **in front of** Caddy (e.g. Nginx Proxy Manager), separated by spaces. See “Proxy in front of Caddy”. |
| `UPLOAD_QUOTA_MB` | How much space own instructions (PDF/JPG/PNG) and voucher PDFs may take together per account, in MB (default `2048`). The content of every file is checked; a file whose content does not match its type is rejected. |
| `DATA_KEY` | Key (32 bytes, Base64) for the encrypted secrets in the database: `openssl rand -base64 32`. Takes precedence over `DATA_KEY_FILE`. |
| `DATA_KEY_FILE` | File with the key, outside `data/` (compose.yaml: `/app/keys/data-key`, default `<APP_ROOT>/keys/data-key`). If it is missing, the server takes the same file under its old name `datenschluessel` (with a warning); if that is missing too, the first start creates it (readable only by the owner). |
| `DATA_KEY_DIR` | Only `compose.yaml`: folder on the machine with the data key (default `./keys`, in the container `/app/keys`). Older installations set `./schluessel` or rename the folder (UPGRADE.md#schluessel-ordner). |
| `DATA_KEY_CREATE` | Only `1`: the service `keys` creates a new key although `./data` already contains data, and a server without this service creates one although the database already held secrets (otherwise it refuses to start) — only if the key is in `DATA_KEY` or lost. |
| `ADMIN_PASSWORD` | Password of the admin created at the first start (only `npm start`; `compose.yaml` does not pass it on). Otherwise a random password is generated and stored in `keys/start-password/admin.txt` (mode 0600); the log names only the path, and the file disappears with the first password change. |
| `SESSION_SECRET` | Mandatory in production (otherwise the start aborts). With Docker as a file: `SESSION_SECRET_FILE` (set by `compose.yaml`). |
| `NODE_ENV` | Only `development` and `test` relax the rules (start bans, superuser ban, error texts, secure cookie). **Without a value the production rules apply** as with `production`. |
| `PGSSLMODE` | TLS to the database. If it lies on another computer (not `postgres`, not loopback), set `verify-full` (or `sslmode=verify-full` in `DATABASE_URL`); otherwise the start warns with `[database]` (“External database”). |
| `DATA_KEY_ALT_FILE` | Only during a key change: the previous data key (`scripts/ops/rotate-data-key.sh`, UPGRADE.md#datenschluessel-wechseln). |
| `MAIL_CONSOLE_WITH_TOKEN` | Without SMTP the server writes every mail into the log, the link in it **without a token** — every administrator sees the log, and a reset link is access to the account. The recipient address appears there masked (`m…@example.org`). `1` shows the complete link and the full address, for instance on a development machine without a mail server. With `NODE_ENV=production` the server refuses to start with it. |
| `BRICK_HOST` | Name or IP address of the server for Caddy (mandatory with `compose.yaml`). Without `APP_BASE_URL`, `https://BRICK_HOST` applies. Passkeys need a name, not an IP address. |
| `CA_CERTIFICATE` | Path to the root certificate of the internal CA (set by `compose.yaml`). `/ca.crt` and the fingerprint `fp` in the QR code come from it. |
| `TOKEN_IDLE_DAYS` | Days without use after which a device access (token) expires (default `90`, at least `1`). Every use pushes the deadline back; it is written at most once per day. In addition every access ends at the latest after `TOKEN_MAX_DAYS`. |
| `REQUIRE_SECOND_FACTOR` | `all` (default) or `admins`: who must first set up a code generator after sign-in before the application opens. With `all` this applies to every account; an account with “Passkey only” and at least one passkey is exempt. With `admins` only for administrators; in production that starts only with `REQUIRE_SECOND_FACTOR` in `PROTECTION_OFF_CONFIRMED`. |
| `TOKEN_MAX_DAYS` | Maximum lifetime of a device access from sign-in, in days (default `90`, `1` to `365`). The exchange (rotation) does not extend it; afterwards the app signs in again. There is no access without expiry. |
| `WEB_TOKEN_MAX_DAYS` | Maximum lifetime of a device access created in the browser (settings, `token-create`), in days (default `30`, `1` to `365`, never above `TOKEN_MAX_DAYS`): such a token carries no request key. |
| `REQUEST_PROOF_REQUIRED_FROM` | From this day (`YYYY-MM-DD`, UTC) every app access must sign its requests with the device key. An access without a request key (app before request signing, device without key attestation, token created via the API) receives, ten minutes after its sign-in — at the exchange as at every request — `401 request_proof_required` and must sign in again with a current app. Empty: at once (`2026-12-28`). A later day gives older apps time. `off`: such accesses keep working unsigned; in production that starts only with `REQUEST_PROOF_REQUIRED_FROM` in `PROTECTION_OFF_CONFIRMED`. Whether an access is bound is shown in the device list in the account. |
| `REQUEST_KEY_WITHOUT_ATTESTATION` | `1` binds app accesses of devices whose key Android does not vouch for (unlocked bootloader, another system, no key attestation), marked in the device list; default `0`: such devices are signed out ten minutes after each sign-in from `REQUEST_PROOF_REQUIRED_FROM` on. Weakens the binding for every account (docs/SECURITY-DESIGN.md, “Device-bound app tokens”); production starts with it only when `PROTECTION_OFF_CONFIRMED` names it. |
| `PASSKEY_ANDROID_CERTIFICATES` | SHA-256 fingerprints of further app signing certificates (comma-separated), for example of the free version. The published app is built in. They decide whose passkeys and device keys the server accepts and what `/.well-known/assetlinks.json` names. `only:` in front replaces the built-in ones, `only:` alone accepts no app. |
| `PROTECTION_OFF_CONFIRMED` | Names of the settings that deliberately switch off a protective layer (`COOKIE_SECURE`, `HSTS_MAX_AGE`, `REQUEST_PROOF_REQUIRED_FROM`, `REQUEST_KEY_WITHOUT_ATTESTATION`, `REQUIRE_SECOND_FACTOR`, `DB_SUPERUSER_ALLOWED`, `PGSSLMODE`, `DATA_KEY_FILE`), separated by commas. Without naming them production refuses to start (UPGRADE.md#schutz-aus). Final deletion (trash, all data) always requires password, code or passkey, also from the app; `APP_DELETION_STEP_UP_FROM` no longer exists. |
| `SESSION_IDLE_MINUTES` | Minutes without activity after which a **web app session** is signed out (default `240`, i.e. four hours). Only affects the browser — the Android app comes with a bearer token and without a cookie; `TOKEN_IDLE_DAYS` applies to it. The deadline SLIDES: as long as someone works, it does not expire; it counts from the last request. It cannot be switched off: `0` is invalid and, like every invalid value, refuses the start. |
| `SESSION_MAX_HOURS` | Hours from sign-in after which a **web app session** ends, even if it is being used (default `168`, one week). Unlike `SESSION_IDLE_MINUTES` this deadline does not slide. An invalid value refuses the start with a message that names the variable. |
| `SESSION_ADMIN_IDLE_MINUTES`, `SESSION_ADMIN_MAX_HOURS` | Shorter deadlines for **administrator sessions** in the browser: idle time in minutes (default `30`) and maximum lifetime from sign-in in hours (default `12`). At most as long as `SESSION_IDLE_MINUTES` or `SESSION_MAX_HOURS`. Every request of the open page counts as activity. |

See `UPGRADE.md` for the changes compared to the previous version.

## Setting up API keys
An administrator enters them in the setup wizard or under *More → Server administration*; they are stored encrypted.

| Provider | What for | Where |
| --- | --- | --- |
| **Rebrickable** (needed) | catalogue, sets, parts, minifigures, images | <https://rebrickable.com/api/> (account, then settings → API) |
| **BrickLink** (optional) | market prices | <https://www.bricklink.com/v2/api/register_consumer.page> |
| **Brick Owl** (optional) | market prices, instead of BrickLink | <https://www.brickowl.com/user/api_keys> |
| **Brickset** (optional) | instructions, barcodes | <https://brickset.com/tools/webservices/requestkey> |

BrickLink ties the token to an IP address. If your connection has a **fixed public address**, enter that with the mask
`255.255.255.255`. Only with a changing address use `0.0.0.0` for both: the token then works from **any** address,
so whoever gets hold of it can use your BrickLink access. Treat it like a password and delete it there when in doubt.

With both keys entered, *Schedules and prices* decides whose prices count. The server keeps the prices, histories and
numbers of both apart, so switching back and forth loses nothing.

## CSV format
```csv
set_number,quantity
75192,1
10300,2
```

An export also has `purchase_price`, `condition`, `acquired_at` and `missing_parts`: what one copy of the set lacks, as
`part number:colour id*quantity` or `figure number*quantity`, separated by spaces (`3001:4*2 fig-000123*1`). The import
takes it over only for a set it creates; a set already there keeps its own list, and an entry it cannot read is left out.


## Tests

```bash
export TEST_DATABASE_URL=postgres://tester:tester@127.0.0.1:5432/cattest
REQUIRE_DB=1 npm test                         # whole suite, in parallel
REQUIRE_DB=1 npm test -- test/devices/qr-address.test.js  # single files, same setup
REQUIRE_DB=1 npm test -- test/qr-address.test.js  # the same: a name finds the file in its folder
REQUIRE_DB=1 npm test -- test/devices         # all files of an area
npm run test:serial                          # everything one after the other on the base DB
npm run test:unit                            # only files without database and browser
```

`npm test` (`scripts/test-run.js`) builds once into `dist/`, creates from
`TEST_DATABASE_URL` a template database `<name>_template` (base and
migrations) and gives every test file its own copy of it. The files
run in parallel (`TEST_PARALLEL`, default twice the number of cores, at most 8),
browser tests and files with the mark `@serial` afterwards one by one. Whatever databases and roles the
suite creates are called `<name>_template_…`; the next
run removes leftovers of them. The user of the test DB needs `CREATEDB`; some
files (database role, backup) need superuser rights.

The run skips the build if the sources have not changed since the last build:
`dist/.test-build-hash` holds a content hash over server
sources, migrations, `public/js`, language files, build scripts and
`package-lock.json`. `npm run test:unit` (`--unit`) chooses the files that name no
database, server or browser helper, and creates no template; they
run against an unreachable database with `REQUIRE_DB=1`, so a wrongly
classified file turns red instead of being skipped.

| Variable | Effect |
|---|---|
| `TEST_DATABASE_URL` | Base database. Without it only the tests without a database run. |
| `REQUIRE_DB=1` | A missing database (or missing rights, `psql`, `pg_dump`) is an error instead of a skip. Set in the CI. |
| `REQUIRE_BROWSER=1` | The same for Chrome: without a browser the browser tests fail instead of silently skipping. `npm test` sets it itself. |
| `SKIP_BROWSER=1` | Explicitly allows `npm test` to skip browser files without Chrome (otherwise red). |
| `CHROME_BIN` | Path to Chrome/Chromium, if not under `/usr/bin/google-chrome` or `/usr/bin/chromium`. |
| `CADDY_BIN` | Path to `caddy` for the Caddyfile tests; skipped without it. |
| `REQUIRE_CADDY=1` | A missing Caddy is an error. Set in the CI (Caddy from the image in `compose.yaml`). |
| `REQUIRE_BASE_TEXT=1` | The text comparison of `db/base.sql` is red instead of skipped if `pg_dump` has a different major version from the one in the file's header. Set in the CI. |
| `TEST_PARALLEL_BROWSER` | Browser files at the same time (default 1; each file with its own database, port and Chrome profile). 2 in the CI. |
| `TEST_CHROME_SHARED` | `1`: one Chrome for all browser files, a separate browser context per test (experiment; measured not faster, default off). |
| `TEST_NACHLAUF=aus` | An exceeded deadline is red. Otherwise the file is re-run on its own and appears as a warning at the end of the run. |

Without `REQUIRE_DB=1` (or with `SKIP_BROWSER=1`) a green run is no proof:
the affected files then skip themselves.

**Structure:** the test files lie in folders by area, organised like `src/` and
`views/`; the kind is in the name. A file name occurs only once in the tree
(`scripts/checks/check-counter-checks.js` checks this), so that a reference
`x.test.js` in a counter-check stays unambiguous.

| Folder | Content |
|---|---|
| `account`, `login`, `session`, `devices` | Accounts and account administration, sign-in including password, second factor and passkeys, sessions and device tokens, devices (pairing, attestation, request signing) |
| `household`, `shares` | Household, shares |
| `collection`, `parts`, `wanted`, `catalog` | Sets, acquisitions, storage locations, CSV import and export; parts, minifigures, parts list; wanted list; catalogue and barcode |
| `finances`, `vouchers` | Finances, prices, price alerts; vouchers |
| `images`, `instructions`, `jobs`, `mail` | Images and image proxy, instructions and PDF, background jobs, mail |
| `clients` | Outbound requests (`clients/`, redirects, limits) |
| `management` | Settings, setup, administration page, monitor, data export |
| `security` | Access protection across the areas (other accounts, CSRF, limits, throttling, idempotency, secrets) |
| `db` | Schema, migrations, transactions, roles, row security |
| `contract` | API contract, OpenAPI, generated types |
| `ui`, `layout` | Interface in general (jsdom and Chrome); dimensions in all designs, widths and font sizes |
| `ops` | Operation and tools: Compose, Caddy, backup, keys, start, CI scripts, bundle, coverage, structure rules |

| Kind | Recognisable by |
|---|---|
| with a database | name ends in `-db.test.js` |
| in a real Chrome (layout, keyboard, CSP) | name ends in `-browser.test.js`, `helpers/app-browser` |
| interface in jsdom | name usually ends in `-ui.test.js`, `helpers/ui` (responses checked against the API contract) |

**Coverage:** `npm run coverage` (= `npm test -- --coverage`) measures the server
(`dist/`) and the interface (via an instrumented bundle with a source map back to `public/js/`)
and writes `coverage/lcov.info`, `coverage-final.json`, `coverage-summary.json` and
`coverage/areas.json`. `node scripts/coverage.js check` compares the
areas with `scripts/coverage-limits.json`.

**In the CI** the suite runs in five parts (`npm test -- --shard i/5 --summary
<file>`). The files are distributed by their measured run time
(`scripts/test-durations.json`): the longest first onto the part with the least
work, browser, `@serial` and other files weighted by their parallelism;
an unmeasured file counts with the median of its kind. The mandatory job `test`
waits for all parts and the checks, prints with `node scripts/test-run.js
--aggregate <folder>` the common summary line including seconds per part and
checks the coverage merged with `node scripts/coverage.js merge <folder>`.
As the artefact `test-durations` it lays the run times of this run over
the checked-in ones; if the parts drift apart, this file replaces
`scripts/test-durations.json`. Locally `npm test -- --durations
scripts/test-durations.json` writes the same measurement.

The API exists only under `/api/v2/`. Its contract (zod schemas in
`src/contract/`) is checked against every response during the test run; the comparison
with the Android app reads `shared/app-interface.json` (generated from the app's source code;
`test/contract/app-interface.test.js`).

Rules for new tests are in `docs/CONTRIBUTING-RULES.md`: a test checks
behaviour, not source text; it names its counter-check in its header (what was broken
and which part then turned red); empty lists check nothing.
