# Upgrade notes

*[Deutsch](UPGRADE.de.md) · English*

This page says what an installation must look like today, what the server checks at
start and which steps an update needs by hand. How to install
from scratch is in `README.md` (“Docker”).

The anchors (`#…`) of this page keep their German IDs: error messages of the server and
the scripts link to them.

The former version of this page listed every change since section 13 with
its derivation (83 sections, 2,759 lines, in German). It is completely in
git: `git show 83d65e5d:Web-App/docs/ops/UPGRADE.md`; older states with
`git log -p -- Web-App/UPGRADE.md Web-App/docs/ops/UPGRADE.md`.

## Update

`compose.yaml` and the scripts come from the repository, the programs from the images. Both must be from
the same release:

```bash
sh scripts/ops/backup.sh           # a backup first
git fetch --depth 1 origin tag vX.Y.Z && git checkout vX.Y.Z   # the release; .env, secrets/ and data/ stay
sh scripts/ops/check-image.sh      # verifies the signature, enters BRICK_IMAGE as a digest, pulls
docker compose up -d           # db-roles, migration, db-grants, then app and jobs
```

**Always update server and Android app together**: the app only speaks
`/api/v2` in the version of the same state. First the server, then the
app right away.

Whoever sets `BRICK_TAG` in `.env` gives it the same number (without `v`); the default `latest` is the newest release.
If `git checkout` refuses because of changed files, keep your changes in `.env` or `compose.override.yaml` instead
and undo them with `git checkout -- <file>`.

An update is supported from every database from migration 0050 on. For older ones
see [cut-off 0050](#stichtag-0050).

## Target state of a Docker installation

| What | Where | Section |
| --- | --- | --- |
| App image as a signature-checked digest; PostgreSQL is the official `postgres:18-alpine` | `.env`: `BRICK_IMAGE`; `compose.yaml` | [Images](#image-digest) |
| Passwords as Docker secrets | `./secrets/` (700, files 444) | [Secrets](#geheimnisse) |
| Data key outside `data/` | secret `./secrets/data_key` (new installations); older ones keep `./keys/data-key`, named in `DATA_KEY_SECRET_FILE` | [Data key](#datenschluessel-ort) |
| Six database roles: migration, runtime, jobs, system jobs, web system and system (kept, no service receives it); a read role on request | `postgres/app-role.sql` in the app image (services `db-roles`, `db-grants`) | [Roles](#eigene-datenbankrolle) |
| Migrations only via the service `migration` | `compose.yaml` | [Migration role](#migrationsrolle) |
| HTTPS by your own reverse proxy at the fixed address `PROXY_IP` | `.env` | [Proxy](#vorgelagerter-proxy), [Certificate](#ca-einrichten) |
| `APP_BASE_URL` set | `.env` | [Start checks](#startpruefungen) |
| Backups encrypted to an age recipient | `./backup-recipients.txt` | [Backup](#backup-empfaenger) |

Without Docker (`npm start` with your own database) the same applies accordingly:
run `postgres/app-role.sh` as superuser with the passwords of the roles,
migrations with `node dist/startup/migrate.js` as the migration role,
then `postgres/app-role.sh` once more ([Privileges after the migrations](#rechte-nach-migration)),
the web process (`ROLE=web`) as `brickinventory_app`, the jobs process
(`ROLE=jobs`, also `ROLE=beides`) as `brickinventory_jobs`
([Jobs role](#jobsrolle)), each with `PGSYSTEM_USER`/`PGSYSTEM_PASSWORD`
and `PGSYSTEM_WEB_USER`/`PGSYSTEM_WEB_PASSWORD`.

<a id="startpruefungen"></a>
## What the server checks at start

In production (every environment except `NODE_ENV=development` or `test`, so also
without `NODE_ENV`) the server refuses to start and names the reason in the
log if:

- `SESSION_SECRET` is missing, still carries the example value or is shorter than 32 characters;
- the database uses the example password `brickinventory_secret`;
- `TRUST_PROXY` names a network of more than 8 addresses (with `PROXY_NETWORK_CONFIRMED=1`
  up to `/16` or `/64`);
- `APP_BASE_URL` is missing (deliberately without: `APP_BASE_URL_MISSING_OK=1`);
- one process would take over requests and background work at the same time (`ROLE=both`,
  also without `ROLE`) and `ROLE_COMBINED_CONFIRMED=1` is missing ([Roles](#rolle-getrennt));
- `MAIL_CONSOLE_WITH_TOKEN=1` is set;
- the app connects as a database superuser or the runtime role bypasses
  row security (owner of the tables or `BYPASSRLS`) — see
  [Superuser exception](#superuser-ausnahme);
- the system role is subject to row security ([System role](#systemrolle));
- `set_config('app.account', …)` of the runtime role still opens an account
  (migration 0150 is missing), a process with jobs (`ROLE=jobs` or
  `beides`) does not connect as the jobs role or the pure web process
  (`ROLE=web`) may execute `assert_account` ([Jobs role](#jobsrolle));
  the last check lets `DB_ALLOW_WEB_ACCOUNT_ASSERT=1` through with a warning;
- the database is older than migration 0050 ([Cut-off](#stichtag-0050)),
  migrations are open that only the service `migration` may apply, or
  it already carries a migration that this image does not know
  ([Back to an older version](#zurueck-auf-eine-aeltere-fassung));
- the data key is missing, is not a valid key, lies under the old and the new
  name or differently in `data/` and `keys/`, or the given
  Docker secret is missing ([Data key](#datenschluessel-ort));
- a setting switches off a protective layer and `PROTECTION_OFF_CONFIRMED`
  does not name it ([Switching protection off](#schutz-aus)), or
  `APP_DELETION_STEP_UP_FROM=off` is still set;
- `TRUST_PROXY` names the Docker gateway, or `METRICS_TOKEN` is shorter than 24
  characters (both only with their name in `PROTECTION_OFF_CONFIRMED`).

Not a start check, but the same variable: with `APP_BASE_URL` set, browsers reach the
app only under that name, `localhost` or an IP address; any other name gets 421.

The service `keys` creates no new key as long as `./data` already
contains data ([Key folder](#schluessel-ordner)); then `app`
and `jobs` do not start either.

Loud but allowed (warning at every start): `DB_ALLOW_SUPERUSER=1`,
`DB_ALLOW_ROW_SECURITY_BYPASS=1`, `DB_ALLOW_WEB_ACCOUNT_ASSERT=1`,
a data key under its old name `datenschluessel`, and every exception confirmed in `PROTECTION_OFF_CONFIRMED`.

<a id="schutz-aus"></a>
### Switching protection off only with confirmation

Up to this version the start reported a switched-off protective layer only as a
warning. Now production refuses to start until `PROTECTION_OFF_CONFIRMED`
in `.env` names exactly this setting (several separated by commas):

| Setting | Name in `PROTECTION_OFF_CONFIRMED` |
|---|---|
| `COOKIE_SECURE=0` (operation without TLS, README “Without HTTPS”) | `COOKIE_SECURE` |
| `HSTS_MAX_AGE=0` | `HSTS_MAX_AGE` |
| `REQUEST_PROOF_REQUIRED_FROM=off` | `REQUEST_PROOF_REQUIRED_FROM` |
| `REQUEST_KEY_WITHOUT_ATTESTATION=1` | `REQUEST_KEY_WITHOUT_ATTESTATION` |
| `REQUIRE_SECOND_FACTOR=admins` | `REQUIRE_SECOND_FACTOR` |
| `DB_SUPERUSER_ALLOWED=1` | `DB_SUPERUSER_ALLOWED` |
| remote database without `PGSSLMODE=verify-full` | `PGSSLMODE` |
| data key (`DATA_KEY_FILE`, `DATA_KEY_ALT_FILE`) in `data/` | `DATA_KEY_FILE` |
| `TRUST_PROXY` names the Docker gateway (the first address of the network, e.g. `172.28.73.1`) | `TRUST_PROXY` |
| `METRICS_TOKEN` shorter than 24 characters | `METRICS_TOKEN` |

Example for a trial operation without HTTPS:
`COOKIE_SECURE=0` and `PROTECTION_OFF_CONFIRMED=COOKIE_SECURE`. Every start names
the confirmed exceptions in the log. `APP_BASE_URL_MISSING_OK=1`,
`ROLE_COMBINED_CONFIRMED=1` and `PROXY_NETWORK_CONFIRMED=1` remain confirmations
of their own.

`APP_DELETION_STEP_UP_FROM` no longer exists: final deletion (an entry
in the trash, emptying the trash, deleting all data) always requires password,
code or passkey, also from the app. If `APP_DELETION_STEP_UP_FROM=off` is still
in `.env`, production does not start; delete the line. Any other value is
only reported as obsolete.

## Setting up and switching over

<a id="image-digest"></a>
### Images as a checked digest

`compose.yaml` pulls every service except the database via `BRICK_IMAGE` from `.env`, as a digest.
`sh scripts/ops/check-image.sh`
verifies its signature with `cosign verify` against `docker-publish.yml` on `main`,
only then enters the digest and pulls the images; if the
check fails, it changes nothing. If `cosign` is not on the machine, the script runs it as the container
`ghcr.io/sigstore/cosign/cosign`, pinned by digest (`COSIGN_IMAGE` in the environment names another one).
An image older than the installed one is refused: its signature is still valid, so a tag moved back would
pass otherwise, and the database does not go back with the programs. On purpose, together with a backup from
that version: `check-image.sh --allow-downgrade`. If the files in the folder belong to another release than the
images, the script says so and names the `git checkout`.
`BRICK_TAG` chooses which tag it follows: `latest` (default, newest release), a version
such as `1.1` or `1.1.0`, or `edge` (every build of `main`).
Built yourself: `BRICK_IMAGE=brickinventory:lokal`, then `docker compose up -d --build`.

<a id="postgres-image"></a>
The database runs on the official `postgres:18-alpine`. `docker compose pull` (also at the end of `check-image.sh`) brings
its newest build, `docker compose up -d` starts it; neither needs a release of ours. Never set the tag to `latest` or
`18`: a new major version cannot read the data ([PostgreSQL 18](POSTGRES-18.md)), and the Debian images use another user
id and sort order. Whoever wants only a build they checked themselves pins it in an override file
(`image: postgres:18-alpine@sha256:…`). The roles are set up by the services `db-roles` and `db-grants` from the app image, so they always
match the migrations. `check-image.sh` refuses an own `compose.yaml` that still names `POSTGRES_IMAGE`
([why and what to do](#eigenes-postgres-image)).

<a id="geheimnisse"></a>
### Secrets

`SESSION_SECRET`, `DB_PASSWORD`, `DB_APP_PASSWORD`, the passwords of the
migration, system and web system roles (and of pgweb) lie as files in
`./secrets/` and reach the containers as Docker secrets under `/run/secrets/`,
not via the environment. `sh scripts/ops/setup-secrets.sh` creates missing
files (taken over from an old `.env`, otherwise random) and
never overwrites; `check-image.sh` calls it as well. Delete the old lines from
`.env` afterwards. Treat `./secrets/` like `./keys/`: not
in the repository, not next to the backups. A different location: `SECRETS_DIR` in `.env`;
for an older `./geheimnisse/` see [Operating names](#secrets-ordner).

<a id="datenschluessel-ort"></a>
### Data key

The key of the encrypted values (API keys, SMTP password,
vouchers, second factor, email addresses and names) lies in `./secrets/data_key` on a new installation
([Docker secret](#datenschluessel-secret)). Installations from before that have it in `./keys/data-key`; the
folder is `DATA_KEY_DIR` in `.env` (default `./keys`). The rest of this section is about them.

If one still lies in `data/.datenschluessel` (in every backup of `data/`),
the service `keys` copies it to `./keys/data-key`, and the start of `app`
deletes the copy in `data/`. Without `compose.yaml` the server moves it
itself to the location from `DATA_KEY_FILE` (default `keys/data-key`, readable only by the
owner). If that does not work — folder read-only, Docker secret instead of a
file, copy in `data/` not deletable — the server refuses to start in production.
Then by hand:

```
docker compose down
mkdir -p keys
mv data/.datenschluessel keys/data-key
docker compose up -d
```

With the Docker secret (default, [below](#datenschluessel-secret)) store the file as
`./secrets/data_key` and delete `data/.datenschluessel`.

`scripts/ops/backup.sh` never puts it into the archive; `BACKUP_KEY_TARGET` (formerly
`BACKUP_SCHLUESSEL_ZIEL`, still valid) stores it separately as `data-key`.

<a id="schluessel-ordner"></a>
**From `./schluessel` to `./keys`.** Up to this version the folder was called
`./schluessel`, the file `datenschluessel` (during a change `datenschluessel.alt`),
in the container `/app/schluessel`. Whoever uses the supplied `compose.yaml`
chooses **one** of the two before calling `docker compose up -d`:

```bash
docker compose down
mv schluessel keys                                  # a) rename the folder
# or
echo 'DATA_KEY_DIR=./schluessel' >> .env            # b) keep the folder
docker compose up -d
```

At the next start the service `keys` renames `datenschluessel` to
`data-key` and `datenschluessel.alt` to `data-key.old` (the content stays
the same byte for byte). Whoever does neither and starts the update as intended with
`sh scripts/ops/check-image.sh` gets way b) by itself: if there is only
`./schluessel` and no `./keys` and `DATA_KEY_DIR` is not set, the
script writes `DATA_KEY_DIR=./schluessel` into `.env` once (like `SECRETS_DIR` for
`./geheimnisse`). Whoever starts without the script gets an empty
folder `./keys`: the service `keys` then aborts because `./data` contains data,
and `app` and `jobs` do not start — `docker compose logs
keys` names the two ways. Then first remove the empty folder with `rmdir keys`,
otherwise `mv` moves `schluessel` into it. Until December 2026 the
service itself was called `schluessel` ([Old names](COMPOSE.md#alte-namen)).

An **own compose file** that mounts `./schluessel:/app/schluessel` and
explicitly sets `DATA_KEY_FILE=/app/schluessel/datenschluessel` (and
`DATA_KEY_ALT_FILE=/app/schluessel/datenschluessel.alt`)
keeps running unchanged with the new image: the service `keys` only sees
`/app/schluessel` there, keeps the old names and renames nothing;
`scripts/ops/rotate-data-key.sh` and `scripts/ops/backup.sh` find `./schluessel`
as well. Switching over is voluntary: rename the folder as above, then enter
`./keys:/app/keys`, `DATA_KEY_FILE=/app/keys/data-key` and
`DATA_KEY_ALT_FILE=/app/keys/data-key.old` in your own file.

`DATA_KEY_CREATE=1` in `.env` allows a new key despite data in
`./data` — only if the key is in `DATA_KEY` or really lost;
whatever it encrypted is then no longer readable. The server
itself (operation without the service `keys`) also creates a missing key only for
a database that never had one: if `run_state` contains the marker
`data_key_in_use` (or the older `altbestand_v2`), it refuses to start with
“No data key at …” until the key is back or the process starts with
`DATA_KEY_CREATE=1`.

<a id="zurueck-auf-eine-aeltere-fassung"></a>
**Back to an older version:** migrations only run forwards. If the
newer image has already applied migrations, `migration`, `app` and
`jobs` of the older image refuse to start (“The database is newer than this version
(migration …)”), instead of working on a schema they do not know.
The way back is then only with the backup from before the update
([Backup](#backup-empfaenger), `scripts/ops/restore.sh`) or to a version
that already contains this migration. Without a new migration the older
version starts normally.

Data key with an older version: the old image only knows
`./schluessel/datenschluessel` and otherwise creates a new key. So beforehand
`mkdir -p schluessel && mv keys/data-key schluessel/datenschluessel`
(or within `DATA_KEY_DIR=./schluessel`
`mv schluessel/data-key schluessel/datenschluessel`).

<a id="datenschluessel-secret"></a>
**As a Docker secret (default):** `compose.yaml` mounts the data key as the
Docker secret `data_key`, no longer from a volume. The source on the
machine is `DATA_KEY_SECRET_FILE` in `.env`, otherwise `./secrets/data_key`.
`sh scripts/ops/setup-secrets.sh` (also via `scripts/ops/check-image.sh`):

- **New installation** (empty `./data`): creates `./secrets/data_key`.
- **Existing installation with `./keys/data-key`:** the key stays where it is, byte for
  byte; the script writes
  `DATA_KEY_SECRET_FILE=./keys/data-key` into `.env` once. Nothing to copy, no `sudo`.
- **Key still in `data/.datenschluessel`:** the script aborts and names
  the command: `sudo install -m 0444 data/.datenschluessel secrets/data_key` and
  then `sudo rm data/.datenschluessel`.

**Upgrade order:** `docker compose down`, `sh scripts/ops/check-image.sh`
(calls `setup-secrets.sh`), `docker compose up -d`. Whoever calls `docker compose up -d` directly
without the source existing gets an error from Compose about the
missing secret file; then run the script afterwards. Whoever already has
`COMPOSE_FILE=compose.yaml:compose.data-key-secret.yaml` in `.env` can delete the
line; the file only repeats what `compose.yaml` says.

If the source (or `DATA_KEY_FILE` without Compose) lies inside `data/`,
script, service `keys` and server refuse to start, unless
`PROTECTION_OFF_CONFIRMED` names `DATA_KEY_FILE` ([Switching protection off](#schutz-aus)).
If the file is missing, the server does not start instead of creating a new key.
The emergency copy (`BACKUP_KEY_TARGET`) is still needed: keep it separate
from `data/` and from `secrets/`.

<a id="datenschluessel-wechseln"></a>
**Changing it** (suspected leak):

```bash
sudo sh scripts/ops/rotate-data-key.sh            # old key → keys/data-key.old, a new one in the secret file
docker compose logs jobs | grep "key rotation"
sudo sh scripts/ops/rotate-data-key.sh finish
```

At start the service `jobs` rewrites everything that only the old key
opens. Recovery codes of the second factor cannot be
converted: before `finish` every account with a second factor creates new codes.
Stored idempotency responses are discarded in the process.

<a id="eigene-datenbankrolle"></a>
### Database roles

| Role | Who | May |
| --- | --- | --- |
| `brickinventory_migration` | service `migration` | owns database, schema, tables; applies migrations |
| `brickinventory_app` | `app` | read and write rows, under row security; an account only with its session or token |
| `brickinventory_jobs` | `jobs` | like app (member), plus `assert_account`: jobs on behalf of an account |
| `brickinventory_system_jobs` | `jobs` (work across accounts) | table privileges like `brickinventory_system`, but `NOBYPASSRLS`: rows of other accounts only via the policy `system_jobs` on the tables in `jobs_tables` (`postgres/app-role.sql`) and on the copies taken before migrations |
| `brickinventory_system_web` | `app` | without `BYPASSRLS` and without a policy: as tables only global settings, sign-in brake, administration log (read, append) and tables without accounts; accounts, access, devices, household, account settings and jobs only via the owner's `sys_*` functions (0221–0225), sessions via those of 0171, shares via those of 0220 |
| `brickinventory_system` | no service any more; repairs with `psql`, own tools | like app, with `BYPASSRLS` |

The one-off service `db-roles` (`postgres/app-role.sql`) creates the roles at
every `docker compose up -d`, sets their passwords from `./secrets/`
and adjusts the privileges. Backups run as superuser;
`scripts/ops/restore.sh` sets up migrations and privileges again afterwards.

<a id="rechte-nach-migration"></a>
**Privileges after the migrations:** the same script runs once more after the service
`migration` as the service `db-grants`; only then do `app` and
`jobs` start. A new database is created from `db/base.sql`, and this image
contains no privileges; a new table, too, only gets its privileges here.
If the runtime role still finds read access to `users.password_hash` at start,
the server refuses to start and names this step.

<a id="superuser-ausnahme"></a>
**Superuser exception:** as superuser or as a role that bypasses row security,
the server does not start in production (`COPY … PROGRAM` would mean, given a
vulnerability, code execution on the database host; row security would protect nothing).
Whoever deliberately runs it that way lifts exactly the one ban they need;
the start then warns on every run:

| Switch | lifts |
|---|---|
| `DB_ALLOW_SUPERUSER=1` | connection as superuser |
| `DB_ALLOW_ROW_SECURITY_BYPASS=1` | runtime role owns the tables or has `BYPASSRLS` |
| `DB_ALLOW_WEB_ACCOUNT_ASSERT=1` | the pure web process may execute `assert_account` |
| `DB_ALLOW_JOBS_SYSTEM_BYPASS=1` | the system role of the jobs process has `BYPASSRLS` or owns the tables ([Jobs system role](#jobs-systemrolle)) |

The former collective switch `DB_SUPERUSER_ALLOWED=1` still sets all three until 3.0.0;
in production only with `DB_SUPERUSER_ALLOWED` in `PROTECTION_OFF_CONFIRMED`
([Switching protection off](#schutz-aus)). Better replace it with the switch that is
really needed.

<a id="migrationsrolle"></a>
**Migration role:** only the service `migration` knows its password; at the
first start it applies the base schema including the first administrator (start password in
`docker compose logs migration` and `keys/start-password/admin.txt`), afterwards
open migrations, and ends. `app` and `jobs` wait for it and do not start
as long as migrations are open. An older installation switches over with
`sh scripts/ops/separate-roles.sh` (repeatable). Check:

```bash
docker compose exec postgres psql -U brickinventory -d brickinventory -c \
  "SELECT pg_get_userbyid(relowner), count(*) FROM pg_class WHERE relnamespace = 'public'::regnamespace GROUP BY 1"
```

<a id="systemrolle"></a>
**System role:** only `brickinventory_system` lifts the row security of the account tables
(password `./secrets/db_system_password`). Since
December 2026 no service uses it any more (`jobs` takes the
[jobs system role](#jobs-systemrolle)); `db-roles` still creates it, for
repairs with `psql` and own tools.

<a id="systemrolle-web"></a>
**Web system role:** for sign-in and administration the service `app` connects
as `brickinventory_system_web` (password
`./secrets/db_system_web_password`). Vouchers, collection, purchase prices and
the copies taken before migrations are reached only by `jobs`; the re-keying of old values
runs only there, and `app` waits for it at start. Without Docker set
`PGSYSTEM_WEB_USER`/`PGSYSTEM_WEB_PASSWORD`.

<a id="jobs-systemrolle"></a>
**Jobs system role:** the service `jobs` reads foreign CSV, PDF and image files. For work across
accounts (clean-up, re-keying, schedules, due administrator takeovers) it connects
as `brickinventory_system_jobs` (password `./secrets/db_system_jobs_password`): the same
table privileges as the system role, but without `BYPASSRLS`. Other accounts' rows are opened per table by the policy
`system_jobs`, only on the tables in `jobs_tables` (`postgres/app-role.sql`) and on the copies taken before
migrations; the web process's sign-in challenges, `user_sessions` and every new table stay
closed. A jobs process whose system role lifts row security does not start in production (“The
system role of the jobs process lifts row security”); `DB_ALLOW_JOBS_SYSTEM_BYPASS=1` lifts this.
Without Docker call `postgres/app-role.sh` with `DB_SYSTEM_JOBS_PASSWORD` and start the jobs process with
`PGSYSTEM_USER=brickinventory_system_jobs`; a process with `ROLE=both` additionally sets
`PGSYSTEM_WEB_USER=brickinventory_system_web`, otherwise the system frames of its requests also run
under the jobs system role, which lacks the sign-in challenges.

<a id="jobsrolle"></a>
**Jobs role:** since migration 0150 the database itself verifies the account of a request:
the runtime role sees account rows only if the transaction presents the
session ID or the token of the account (`prove_account`). Jobs
act without this secret; only `brickinventory_jobs` may do that
(`assert_account`, password `./secrets/db_jobs_password`). Only the service
`jobs` gets this password. Without Docker call `postgres/app-role.sh` with
`DB_JOBS_PASSWORD` and start the jobs process with `PGUSER=brickinventory_jobs`.
With `ROLE=beides` the one process connects as the jobs role; injected code
could then also name any account in its requests. Whoever
wants the separation runs `app` and `jobs` separately (`docs/SECURITY-DESIGN.md`,
“Code execution in the process”). Check:

```bash
docker compose exec postgres psql -U brickinventory -d brickinventory -c \
  "SELECT r, has_function_privilege(r, 'assert_account(integer)', 'EXECUTE') FROM unnest(ARRAY['brickinventory_app', 'brickinventory_jobs']) r"
```

<a id="ca-einrichten"></a>
### Certificate

Your reverse proxy holds the certificate. Two kinds work:

- **Public name** (Let's Encrypt or another public authority): nothing to install on the devices.
- **Certificate authority of your own:** put its root certificate, never its key, at `data/root-ca.crt` and set
  `CA_CERTIFICATE=/app/data/root-ca.crt` in `.env`. Install the root on every device; the Android app needs only the
  QR code. Restrict the root to your name (name constraints), otherwise it counts for every address on these devices.

<a id="wurzelzertifikat"></a>
**Getting the root onto devices:** load it from `https://<BRICK_HOST>/ca.crt` and compare the fingerprint
before installing:

```
openssl x509 -in data/root-ca.crt -pubkey -noout \
  | openssl pkey -pubin -outform der | openssl dgst -sha256 -binary | base64
```

The same value is shown in the web app in the menu under your name → Android app → Server certificate and as
`fp` in the QR code. The Android app pins it and needs no installation in the
system.

<a id="schluessel-behalten"></a>
**Keeping the key:** under a public CA the Android app pins the key of the certificate. Let the proxy renew with the
same key where it can; a new key makes every app ask once, unless it was announced beforehand or the server proves
itself (both below).

| What ends TLS | What to do |
|---|---|
| Nginx Proxy Manager | It makes a new key at every renewal. Nothing to do as long as it stands at `PROXY_IP` and listens on port 443 there: the server proves itself |
| Traefik | Nothing: it renews its ACME certificates with the same key (not verified here), and the proof works as with Nginx Proxy Manager |
| Caddy | `reuse_private_keys` in the `tls` block |
| certbot with Nginx or Apache | `--reuse-key` once at the next renewal |
| another address or port than `PROXY_IP:443` | name it: `TLS_PROOF_ADDRESS=<address>:<port>` |
| tunnel or CDN (TLS ends at the provider) | `TLS_PROOF_ADDRESS=off`; every app asks after a new key, for which the QR code is the quick answer |

During the first setup the setup check on the sign-in page says whether the proof works; later the log names the first
refusal (`[tls] an app asked for the proof …`).

<a id="schluessel-ankuendigen"></a>
**Announcing a key:** whoever must change the key (certbot without
`--reuse-key`, an own proxy, a deliberate change) creates the new
key beforehand and enters its SPKI fingerprint into `.env`:

```sh
openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out next.key
openssl pkey -in next.key -pubout -outform der | openssl dgst -sha256 -binary | base64
# TLS_NEXT_SPKI=<output>
```

The app reads the value at every API call from the header `X-Tls-Next-Spki`, but
only via a connection with the old, pinned key; whoever briefly controls the DNS
can therefore announce nothing. After a few days, once all devices have
synchronised once, renew the certificate with `next.key` (certbot:
`--csr` or `--key-path`). The app then switches without asking. What is announced
is shown by `/.well-known/brickinventory-next-key.json`. A change that was not announced
still asks for the QR code, unless the server can prove itself (next paragraph).

<a id="server-nachweis"></a>
**The server proves itself:** a signed-in app first asks the server to confirm a new key itself. For this
the server looks up its own certificate at the machine that ends TLS. Without a value it asks the one address in
`TRUST_PROXY` (`PROXY_IP`) on port 443, and withholds the proof if the public name shows another key. Name your proxy
in `.env` if it listens elsewhere, as the app container reaches it: `TLS_PROOF_ADDRESS=172.28.73.10:8443` (IP address
or container name). A named address counts without that second look: it must be the machine whose certificate the app
sees; behind a tunnel or CDN that ends TLS elsewhere set `TLS_PROOF_ADDRESS=off`, or the app reports another server.
The public name is refused: whoever controls its DNS would otherwise be confirmed.

<a id="vorgelagerter-proxy"></a>
### Reverse proxy

The app publishes no port. Your reverse proxy joins its network at `PROXY_IP` (default `172.28.73.10`) and forwards to
`http://app-brickinventory:3000`; the steps and what it must pass on are in `README.md`, “Reverse proxy”.

<a id="runde-24"></a>
`TRUST_PROXY` accepts without further ado only single
addresses or networks of up to 8 addresses (IPv4 `/29`, IPv6 `/120`); a wider network
additionally needs `PROXY_NETWORK_CONFIRMED=1` in `.env`, at most `/16` or `/64`.

<a id="backup-empfaenger"></a>
### Backup

`scripts/ops/backup.sh` only backs up encrypted to an age recipient:

1. On a **different** computer `age-keygen -o backup-schluessel.txt`; keep the
   file offline.
2. Enter the public key (`age1…`) in `./backup-recipients.txt`,
   one per line.
3. `apt install age`, then `./scripts/ops/backup.sh`.
4. Test: `BACKUP_AGE_IDENTITY=backup-schluessel.txt ./scripts/ops/restore.sh
   backups/db_….sql.gz.age backups/data_….tar.gz.age`.

Unencrypted only with `BACKUP_PLAINTEXT=yes`.

`backup.sh` never takes the data key along. Whoever additionally backs up the whole
installation folder (rsync, NAS snapshot) excludes `keys/` and
`secrets/` there and keeps the key once separately (README,
“Backup”); `BACKUP_KEY_TARGET` puts it in a different place on every run.

After a complete backup the script writes the time to
`data/.last-backup`. `GET /api/v2/admin/cache-stats` returns it as `last_backup_at` for your own
monitoring; the pages of the app do not show it.

<a id="backup-vollstaendig"></a>
The script aborts instead of backing up incompletely: if something under `data/` is
not readable or `tar` fails, it ends with exit 1 and removes the half
archive. It must run as root or under the UID of `brickinv` (cron as
root, example in the header of `scripts/ops/backup.sh`).

<a id="heimnetz-sperre"></a>
### No way into the home network (optional)

`postgres`, `db-roles`, `db-grants` and `migration` are attached only to the internal network `db-net`;
`keys` and `data-permissions` run without a network. `app` and
`jobs` need the internet; a rule in `DOCKER-USER` blocks the way out into the LAN.
The network of `app`, `jobs` and your reverse proxy is fixed at
`172.28.73.0/24`; a proxy that serves other machines in the LAN needs its own `RETURN` rule for them.
As root, with the address of your own router:

```bash
N=172.28.73.0/24 ROUTER=192.168.1.1
iptables -N BRICK-LAN 2>/dev/null || iptables -F BRICK-LAN
# Replies to connections from outside, traffic in the own network, DNS via the router
iptables -A BRICK-LAN -m conntrack --ctstate ESTABLISHED,RELATED -j RETURN
iptables -A BRICK-LAN -d "$N" -j RETURN
iptables -A BRICK-LAN -d "$ROUTER" -p udp --dport 53 -j RETURN
iptables -A BRICK-LAN -d "$ROUTER" -p tcp --dport 53 -j RETURN
# Everything else into private networks: rejected
for z in 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 169.254.0.0/16 100.64.0.0/10; do
  iptables -A BRICK-LAN -d "$z" -j REJECT
done
iptables -C DOCKER-USER -s "$N" -j BRICK-LAN 2>/dev/null || iptables -I DOCKER-USER -s "$N" -j BRICK-LAN
```

A mail server in the LAN needs its own `RETURN` rule before the loop.
After a reboot the rules are gone (`netfilter-persistent save`).
Undo: `iptables -D DOCKER-USER -s 172.28.73.0/24 -j BRICK-LAN`.

<a id="ein-web-prozess"></a>
<a id="mehrere-web-prozesse"></a>
<a id="eigentuemer-der-daten"></a>
### Owner of the data

`app` and `jobs` run as `brickinv` with **UID 101 and GID 102**, fixed in the
image. Earlier images assigned the UID at build time; a newer base image moved
it from 100 to 101. What the server wrote with `umask 077`
(thumbnails `*_thumb.jpg`, instructions, uploads) then belongs to the old UID
with mode 0600 and is not readable for the server: many images were missing in the finance view and
elsewhere.

The service `data-permissions` repairs this at start (`BRICKINV_CHOWN=auto`).
If `./data` lies on **NFS with `root_squash`** or **SMB/CIFS**, root in the
container may not change the owner; the start then reports
`[data-permissions] WARNUNG: … Einträge gehoeren weiterhin nicht brickinv` with the
command for the host. Run it once on the NAS or the host and restart:

```sh
chown -R 101:102 /path/to/brickinventory/data
docker compose up -d
```

Whoever wants to force the repair (the drive allows chown):
`BRICKINV_CHOWN=always docker compose run --rm data-permissions`, then
`docker compose up -d`. For SMB/CIFS with a fixed owner
(`BRICKINV_CHOWN=never`), `uid=101,gid=102` belong in the mount options.

<a id="nfs-pfad"></a>
**Network drive: every folder in the path must be traversable.** The services read their files as
`postgres` (UID 70) and `brickinv` (UID 101: `db-roles`, `db-grants`, `migration`, `app`, `jobs`), not as root. For that every folder from the mount point to the file needs the
`x` permission for these users, even if the file itself has `777`. Some NAS (observed with UniFi
Drive in Isolated Mode) set the root of the share to `770` and report the block in the container
as `Stale file handle` (`ESTALE`) instead of `Permission denied`; `db-roles` then ends with
`DB_PASSWORD_FILE="/run/secrets/db_password" is not readable (ESTALE)`. Check and fix:

```sh
sudo docker run --rm --user 70 -v "$PWD/secrets/db_password:/x:ro" alpine cat /x >/dev/null && echo ok
ls -ld /path/to/mountpoint /path/to/mountpoint/brickinventory   # x for everyone?
sudo chmod 755 /path/to/mountpoint
```

### Several web processes

What protects across requests lives in PostgreSQL: request budget, PDF tickets,
sign-in brakes, the lock for unknown tokens (counter and lock), the
account gate for concurrent uploads, voucher PDFs, event streams and
data exports including the limit of two exports on the whole instance
(advisory locks on a separate connection per process, `src/http/accountLimit.ts`;
a crashed process releases its slots with the connection) and the occupied
bytes of the upload quota (on the rows of the files, migration 0252). Per process
only the booking of an upload currently being written remains there; what two processes
let through together is caught by the check after writing. Several
`app` processes behind a load balancer share this (`docker compose up --scale
app=2`). Per process only queues remain that protect its own resources
(catalogue pages in front of its own connection pool, CDN fetches of the image proxy, voucher PDFs), the
throttle of the CSP reports, which protects its log, and the limits per address in front of the sign-in and share
paths (120 and 3000 requests per minute, `src/http/addressLimit.ts`): with `--scale app=2` twice as many pass, while the
counters for failed attempts stay common. Except for these limits each names its reason in
`REASONS` (`src/infra/processWide.ts`). Another process sees an ended session
up to 5 s later (session version in the cache).

<a id="ausweichnamen"></a>
## Versions and fallbacks

The server carries a semantic version (`version` in `package.json`, from 1.0.0); `GET
/api/v2/health` names it as `release`, since December 2026 only to signed-in administrators (the page
“More” shows it there); the sign-in page no longer names a version. Every
fallback for an earlier version is listed in `compat.json` with the version from which it is
dropped (`removeAfter`) and with the day by which it goes at the latest (`sunset`); `npm run lint`
fails as soon as the version or the day is reached. When one is dropped, it is listed here under
“Breaking steps”.

Routes and responses that only remain for published clients name their entry in the
contract (`legacy`). Their responses carry `Deprecation` (RFC 9745, day of marking from `since`)
and `Sunset` (RFC 8594, from `sunset`); a response that only an older app receives (`appBelow`)
carries them only for that app. Today: `GET /api/v2/catalog/bricklink` (all callers) and
`GET /api/v2/trash` (apps below `X-App-Api` 3) and `DELETE /api/v2/trash/:id` (apps below `X-App-Api` 4,
which may delete the entry without step-up until 2027-02-01), and `GET /api/v2/sets` and the lists under
`/api/v2/finance/` when a caller asks for neither `page_size` nor `cursor` (`unpaged-lists`: the whole list in one
answer, until 2027-12-31; a browser session already gets the first 500). The other entries are fields or read paths
without a route of their own; their end is only in `compat.json` and in the OpenAPI contract (`deprecated`).

## Fallback names and their end

Every renaming into English (December 2026) left a fallback for the old
name. They are dropped together with the first version from **1 January 2028** on, in the
same step as the yearly cut-off of old migrations
([MIGRATIONS.md](MIGRATIONS.md)). Until then the start names every old
name in use with this date (variables: server log “variable renamed … old name works until
2028-01-01”; with `compose.yaml` the server does not see the old name, because Compose hands its value on under the
new one, so look into `.env` yourself). The date is stored as `promisedUntil`
in `compat.json`; from this day `npm run lint` fails until the fallbacks are removed,
even if no version 3.0.0 has appeared by then.

| Old name | New name | Fallback |
| --- | --- | --- |
| Environment variables (`ROLLE`, `ERFASSUNG_ZEITZONE`, … — the one list: `variables` of `env-renamed-variables` in `compat.json`) | English names in `.env.example` | the server reads the old name if the new one is missing; `compose.yaml` and `scripts/ops` name exactly the same pairs (`check-renamed-variables.js`) |
| `GEHEIMNIS_ORDNER`, `PGDATEN_ORDNER` | `SECRETS_DIR`, `PG_DATA_DIR` | `${NEW:-${OLD}}` in `compose.yaml` |
| Services `schluessel`, `daten-rechte`, `db-rolle` | `keys`, `data-permissions`, `db-roles` | placeholder services in the profile `legacy-names` ([Old names](COMPOSE.md#alte-namen)) |
| Folder `./schluessel`, files `datenschluessel`, `datenschluessel.alt` | `./keys`, `data-key`, `data-key.old` | the service `keys` renames the files; `check-image.sh` writes `DATA_KEY_DIR=./schluessel` if only the old folder exists ([Key folder](#schluessel-ordner)) |
| Column `pruefsumme` in `schema_migrations` | `checksum` | `db/migrate.ts` renames it once |
| Heartbeat file `/tmp/brickinventory-jobs.lebt` | `/tmp/brickinventory-jobs.alive` | the jobs process writes both |
| CSP path `/csp-bericht` | `/csp-report` | the server accepts reports under both |

Stored values ([ADR 0004](../adr/0004-german-names-that-stay.md)) are not
fallback names and stay.

<a id="brechende-schritte-je-fassung"></a>
## Breaking steps per version

From migration 0050 on; one line per change that requires something by hand or
breaks own tools. Whatever is not listed here is done by `docker compose up -d`.

<a id="gateway-und-metrik-token"></a>
- **Two more settings refuse the start (2.8.0):** `TRUST_PROXY` with the gateway of the Docker network (everybody who
  reaches a published port comes from there and could state any address) and a `METRICS_TOKEN` of fewer than 24
  characters. Put the proxy into the network with the address `PROXY_IP` ([Reverse proxy](#vorgelagerter-proxy));
  a new token: `openssl rand -hex 24`. To keep it: [Switching protection off](#schutz-aus). The compose default is
  not affected.
<a id="einstellungen-import-step-up"></a>
- **Importing the settings file asks for the password or a passkey (2.8.0):** own scripts send `admin_password` (or
  `passkey` as JSON text) as a form field **before** the file of `POST /api/v2/settings/import`; without it they get
  403. The voucher export names unreadable cards in the header `X-Voucher-Findings` (JSON: `total`, `open`, `ids`)
  instead of `X-Gutschein-Befunde`.
<a id="api-strenger"></a>
- **Stricter for own tools that call the API (2.8.0):** nothing to do for the web app and the Android app.
  - `PUT` on a part or minifigure with a new `quantity` or `quantity_delta` ignores `unit_price` and `condition` of the
    same request and names them in `ignored`. Send them in a request of their own, without a new quantity.
  - Deleting the last purchase moves the item to the trash; the answer names the entry in `trash`.
  - `Idempotency-Key` on an upload answers 400 (`idempotency_key_upload`).
  - CSV imports refuse a file of another import (`csv_wrong_file`) and rows with an unreadable quantity, colour ID or set
    number or a purchase date in the future; such a row counts in `errors`.
  - An import that runs during this update and is interrupted by it may end with “interrupted after part of the file had
    been saved”: the old version did not note which rows it had booked. Check the collection before importing again.
<a id="eigenes-postgres-image"></a>
- **The image `brickinventory-postgres` is no longer built (2.8.0):** it only served compose files from before 2.7.0.
  Whoever uses the `compose.yaml` of 2.7.0 or later has nothing to do. An own `compose.yaml` that names
  `POSTGRES_IMAGE` takes over `postgres`, `db-roles` and `db-grants` from the one of this release **before** the update;
  the data folder stays. With the old image new tables would stay without grants, so `check-image.sh` stops there and
  changes nothing. It also removes the line `POSTGRES_IMAGE` from `.env`.
<a id="ohne-caddy"></a>
<a id="caddy-image"></a>
- **Caddy is no longer part of it, PostgreSQL is the official image (2.7.0):** HTTPS comes from your own reverse proxy;
  without one there is no HTTPS any more, so set it up **before** the update. Data, volumes and accounts stay.
  1. Take over the new `compose.yaml` (`git checkout` of the release does that). An override file must no longer name
     `caddy`, `caddy-permissions` and the volumes `ca-root`/`ca-wurzel`, otherwise Compose refuses to start.
  2. Your proxy joins the network of the app (`BRICK_NETWORK_NAME`) and `PROXY_IP` in `.env` becomes its address. If it stood in
     front of Caddy, that is the value of `UPSTREAM_PROXY` (e.g. `PROXY_IP=172.28.73.20`).
  3. Change its target from `https://caddy:443` (or the host's port 443) to `http://app-brickinventory:3000`. It must send
     `X-Forwarded-For` and `X-Forwarded-Proto: https` ([README](../../README.md#eigener-proxy)).
  4. `sh scripts/ops/check-image.sh`, then **`docker compose up -d --remove-orphans`**: without the option the old Caddy
     container keeps running, with ports 80 and 443 and the address `172.28.73.10`.
  5. Make sure apps do not ask about every renewed certificate: what your proxy needs for it is in the table
     [Keeping the key](#schluessel-behalten) (usually nothing from 2.8.0 on).

  Whoever used Caddy's own CA installs the root of the new certificate on the devices or takes a public name; the
  Android app asks once and is linked again with the QR code. To keep the old root, give your proxy the certificates from
  `./caddy` and name `root.crt` with `CA_CERTIFICATE`. Once everything works, the folder `./caddy` can go (it holds
  private keys). These lines in `.env` have no effect any more: `UPSTREAM_PROXY`, `CADDY_IMAGE`, `POSTGRES_IMAGE`,
  `BRICK_TLS`, `ACME_EMAIL`, `HTTPS_BIND`, `CADDY_DIR`, `CADDY_ENABLED`, `CADDY_MEM_LIMIT`, `CADDY_CPUS`,
  `CA_WITHOUT_NAME_CONSTRAINTS`. The images `brickinventory-caddy` and `brickinventory-postgres` stay on Docker Hub
  and get no more updates.
<a id="preisdienst"></a>
- **Two price services (2.4.0, migrations 0323 and 0324):** every stored price now names its service. While the update
  runs, the old web process can read prices but not store new ones; the next price run repeats them. An older version
  cannot store prices on the new schema either, so the way back is the backup. Nothing changes until an administrator
  enters a key for Brick Owl and chooses it; own SQL on the price tables needs `source` in its condition.
<a id="app-zertifikate"></a>
- **The published app is accepted without a setting (December 2026):** the certificates of the Google
  Play app and of the former GitHub APK are built in; `PASSKEY_ANDROID_CERTIFICATES` now **adds** to them.
  A line with just these two values can go. Without them no app could bind its access to the device, and
  every sign-in in the app would end after ten minutes now that signatures are mandatory; accesses that are
  still unbound [sign in once more](#anfragesignatur-vorgabe). `/.well-known/assetlinks.json` therefore answers on every server.
  Whoever deliberately listed only an own build puts `only:` in front of the list; `only:` alone accepts
  no app, as an empty value did before. The start warns if the list is empty while signatures are required.
<a id="container-names"></a>
- **Containers named service first (2.1.0, December 2026):** `app-brickinventory`, `db-brickinventory`,
  `jobs-brickinventory`, `caddy-brickinventory` and so on instead of `brickinventory-app`, …. `docker compose up -d`
  replaces the containers; data, volumes, service names and `.env` stay. An own proxy that
  forwards to `brickinventory-app:3000` must be pointed to `app-brickinventory:3000`, and own scripts that call
  `docker exec` or `docker logs` need the new names (or `docker compose exec app` with the service name).
<a id="personenbezogene-daten"></a>
- **Addresses and names encrypted (December 2026, migrations 0260–0261):** email addresses,
  first and last names and the details of the guest of a share are stored only encrypted in the
  database ([SECURITY.md](../../../SECURITY.md#personenbezogene-daten)). The service `jobs`
  encrypts the existing stock at its next start, also in the copies taken before migrations; until then
  the sign-in still finds older rows via the plain text. Without the data key the
  database is thus no longer readable: key and backup must both be backed up, separately
  from each other. Own tools that read `users.email` or `first_name` directly see ciphertext;
  `sys_account_*` functions that search for an address additionally take the search values.
- **Switched-off protective layers only when confirmed (December 2026):** `COOKIE_SECURE=0`,
  `HSTS_MAX_AGE=0`, `REQUEST_PROOF_REQUIRED_FROM=off`, `REQUIRE_SECOND_FACTOR=admins`,
  `DB_SUPERUSER_ALLOWED=1`, a remote database without `verify-full` and a data key in
  `data/` refuse to start in production until `PROTECTION_OFF_CONFIRMED` names them
  ([Switching protection off](#schutz-aus)). `APP_DELETION_STEP_UP_FROM` is dropped; `off` refuses the start.
  Final deletion always requires the step-up, also the single entry in the trash and the app;
  only published apps below `X-App-Api` 4 still delete the single entry without it until 2027-02-01.
- **Data key as a Docker secret (December 2026):** `compose.yaml` mounts it as the secret
  `data_key`. Before `docker compose up -d` run `sh scripts/ops/check-image.sh` once (or
  `sh scripts/ops/setup-secrets.sh`): for an existing `./keys/data-key` it enters
  `DATA_KEY_SECRET_FILE` into `.env` ([Docker secret](#datenschluessel-secret)).
<a id="latest-ist-release"></a>
- **`latest` is the newest release (December 2026):** a build of `main` is called `edge` and
  `sha-…`; `latest`, `X.Y` and `X.Y.Z` are only set by a release tag `vX.Y.Z` on the same,
  already signed digest (`docs/RELEASING.md`). Whoever wants to keep following every build of `main`
  sets `BRICK_TAG=edge` in `.env`; whoever wants to stay on a version sets `BRICK_TAG=1.1`. The
  signature check of `check-image.sh` stays the same (`docker-publish.yml` on `main`).

<a id="startpasswort-ort"></a>
- **Start password next to the data key (December 2026):** the start password of the first
  administrator lies in `keys/start-password/admin.txt` instead of `data/admin-startpasswort.txt`,
  so that no backup of `data/` carries a valid administrator password. The service `keys` creates the
  folder, `migration` mounts only it writable and moves an old file out of `data/`
  at the next start; `backup.sh` leaves out the old location. An **own Compose file** adds
  `- ${DATA_KEY_DIR:-./keys}/start-password:/app/keys/start-password` to the migration service and the
  dependency on `keys`; otherwise the old file stays (the start warns). Without Docker
  the folder lies under `keys/` next to `data/`.
<a id="datenexport-schranke"></a>
- **Data export with a gate (December 2026):** `GET /api/v2/settings/export/data` runs once per account
  (otherwise 429) and at most twice at the same time on the instance (otherwise 503 with
  `Retry-After`). The archive is created in `data/export-tmp` and deleted after sending;
  `backup.sh` leaves out the folder.

<a id="anmeldetabellen-funktionen"></a>
- **Sign-in tables only via functions (December 2026, migrations 0170–0172):** sessions and the
  second factor now only go through functions; `docker compose up -d` applies the migrations,
  afterwards `db-grants` (`postgres/app-role.sh`) takes the table privileges away from both system roles. Whoever
  runs without Docker calls `postgres/app-role.sh` afterwards; otherwise the pure
  web process refuses to start (“still reaches user_sessions … directly”). Tables with policies now enforce
  row security for their owner too (`FORCE`); the database owner
  (migration role) keeps its way via the policy `database_owner`. Own tools that
  read `user_sessions` with the system role can now only read it as the owner or superuser.
<a id="startsperren-einzeln"></a>
- **Database start bans one by one (December 2026):** `DB_SUPERUSER_ALLOWED=1` keeps working until 3.0.0
  but warns; replace it with `DB_ALLOW_SUPERUSER`, `DB_ALLOW_ROW_SECURITY_BYPASS` or
  `DB_ALLOW_WEB_ACCOUNT_ASSERT` ([Superuser exception](#superuser-ausnahme)).
<a id="anfragesignatur-vorgabe"></a>
- **Request signing mandatory at once (December 2026):** without `REQUEST_PROOF_REQUIRED_FROM` every app
  access without a device key ends with this update, and later ones ten minutes after sign-in, also without
  `NODE_ENV=production` (earlier versions announced 1 February 2027). Whoever used the app on such an access
  signs in once more with a current app (since android-v2026.12.13.1); changes not yet sent stay on the
  device and go out afterwards. The same ends app guest sessions of shares without a device key. To give
  older apps time, set a later day before the update, for example `REQUEST_PROOF_REQUIRED_FROM=2027-02-01`.
  The administration shows under “Jobs” how many accesses are still unbound. With
  `REQUEST_PROOF_REQUIRED_FROM=off` everything stays as before (production starts only with `REQUEST_PROOF_REQUIRED_FROM` in `PROTECTION_OFF_CONFIRMED`, [Switching protection off](#schutz-aus)); with your own
  day, that one applies. API tokens for own scripts (`token-create`) fall under this and additionally
  end after `WEB_TOKEN_MAX_DAYS` (default 30 days, previously `TOKEN_MAX_DAYS`); an existing
  token keeps its end.
<a id="jobs-systemrolle-neu"></a>
- **Jobs system role (December 2026):** for work across accounts `jobs` connects as
  `brickinventory_system_jobs` instead of `brickinventory_system` (`NOBYPASSRLS`, policies `system_jobs`).
  `sh scripts/ops/check-image.sh` creates `./secrets/db_system_jobs_password`, `docker compose up -d`
  does the rest. Whoever does not take `compose.yaml` from the release or runs without Docker: create the file
  with `sh scripts/ops/setup-secrets.sh`, run `postgres/app-role.sh` with `DB_SYSTEM_JOBS_PASSWORD`
  and switch the jobs process's `PGSYSTEM_USER`; otherwise it refuses to start
  ([Jobs system role](#jobs-systemrolle)).
<a id="web-systemrolle-funktionen"></a>
- **Web system role only via functions (December 2026, migrations 0221–0225):** the policy
  `system_web` (`USING (true)`) is dropped entirely. `docker compose up -d` applies the migrations and
  gives the web and jobs system roles the new `sys_*` functions; afterwards `db-grants`
  (`postgres/app-role.sh`) takes away from the web system role `users`, `user_settings`, `api_tokens*`, `passkeys`,
  the sign-in challenges, device and request keys, household, `admin_takeovers`, `jobs`, the
  counters `parts_version_user`/`valuation_version_user` and the number columns of `sets`, `parts`,
  `minifigs`. Whoever runs without Docker calls `postgres/app-role.sh` afterwards; otherwise the
  pure web process refuses to start (“still reaches … users … directly”). Own tools that read accounts with the
  web system role use the functions or the owner.
<a id="web-systemrolle-ohne-bypass"></a>
- **Web system role without `BYPASSRLS` (December 2026, migration 0183):** `db-grants` sets the role
  `NOBYPASSRLS` and created the policy `system_web` for every granted table with row security (since
  0221–0225 none any more, see above). With
  `docker compose up -d` this happens by itself (new database image). Whoever runs `postgres/app-role.sh`
  by hand calls it again after the migrations; otherwise the web process refuses to start
  (“the role for cross-account work is subject to row security”).
<a id="zweiter-faktor-alle"></a>
- **Second factor for everyone (December 2026, default):** without `REQUIRE_SECOND_FACTOR` it is now
  `all`, also for an existing `.env` without the line: every account without a code generator first sets one up
  after the next sign-in. Whoever wants to keep it for administrators only sets
  `REQUIRE_SECOND_FACTOR=admins` and `PROTECTION_OFF_CONFIRMED=REQUIRE_SECOND_FACTOR` ([Switching protection off](#schutz-aus)). Previously (optional): `REQUIRE_SECOND_FACTOR=all` in `.env`
  let every account without a code generator only set one up after sign-in (as before for
  administrators); an account with “Passkey only” and a passkey is exempt. Without the line nothing
  changed. Migration 0164 (`users.passkey_only`) is applied by `docker compose up -d`; whoever runs without Docker
  calls `postgres/app-role.sh` afterwards as always.
<a id="rolle-getrennt"></a>
- **Combined process only when confirmed (December 2026):** the image no longer
  sets `ROLE=both`, and a process with `ROLE=both` (or entirely without
  `ROLE`) no longer starts in production, but reports `[start] ROLE=both …
  start refused`. The supplied `compose.yaml` sets `ROLE: web` for `app`
  and `ROLE: jobs` for `jobs` and needs nothing. An **own Compose file**
  adds `ROLE: web` to the web service and `ROLE: jobs` to the job service. Whoever
  deliberately runs only one process (`npm start`, a single container)
  sets `ROLE_COMBINED_CONFIRMED=1` in `.env`. `STRICT_ROLE` is dropped: the
  refusal is now the default. `npm run dev` (`NODE_ENV=development`)
  starts combined as before.
<a id="caddy-startskript"></a>
- **Caddy's start script as a file (December 2026):** `compose.yaml` mounts
  `caddy-entrypoint.sh` next to the `Caddyfile`; replace `compose.yaml`,
  `Caddyfile` and `caddy-entrypoint.sh` only together (`git pull` does
  that). An own Compose file with the former embedded script keeps running
  unchanged. Caddy starts only when `app` is healthy (previously 502).
<a id="secrets-ordner"></a>
- **Operating names in English (December 2026):** folder `./geheimnisse` →
  `./secrets`, volume key `ca-wurzel` → `ca-root`, files of the own CA
  `caddy/ca/zwischen*` → `intermediate*`. Nothing is renamed at the
  operator's site: if there is only `./geheimnisse`, `sh scripts/ops/check-image.sh`
  (as on every update) enters `SECRETS_DIR=./geheimnisse` into `.env`, and the log
  says so. Whoever builds themselves and does not call `check-image.sh` calls
  `sh scripts/ops/setup-secrets.sh` once or sets the line themselves — otherwise
  `docker compose up` aborts with “bind source path does not exist: …/secrets/…”.
  If both folders exist, the script aborts until one is gone. The
  Docker volume is still called `<project>_ca-wurzel` (`name:` in
  `compose.yaml`); a CA with `zwischen.key` keeps signing, and
  `setup-ca.sh` creates the old names as hard links. An own
  Compose file with the old names keeps running unchanged
  ([Old names](COMPOSE.md#alte-namen)).
<a id="dienste-englisch"></a>
- **Services named in English (December 2026):** `schluessel` → `keys`,
  `daten-rechte` → `data-permissions`, `caddy-rechte` → `caddy-permissions`,
  `db-rolle` → `db-roles`. `docker compose up -d` is enough; data, folders, volumes
  and `.env` stay. The stopped containers with the old names do not run
  and do no harm; remove them with `docker rm brickinventory-schluessel
  brickinventory-daten-rechte brickinventory-caddy-rechte brickinventory-db-rolle`. Own override files and scripts that name the old names
  still load, but no longer take effect there: switch them to the new names
  ([Old names](COMPOSE.md#alte-namen)).
<a id="stichtag-0050"></a>
- **Cut-off: migration 0050.** A database older than
  `0050-teilezaehler-nur-bestehende-konten.sql` does not start. First update to a
  version before the start stages were removed (for example `main` at
  `a529cb3`), start it once until “schema up to date” is in the log, then to
  this one. State: `docker compose exec postgres psql -U brickinventory -c
  "SELECT max(name) FROM schema_migrations"`. Since 1.0.0 the files 0001–0049 are
  folded into `db/base.sql` and no longer in the tree; a database that applied them one by one
  keeps starting (their checksums are in `db/foldedMigrations.ts`).
- **Migration 0105/0106:** set master data only from `rb_sets`; device keys only
  with Android key attestation — old app devices pair again.
- **`./data` and image without root:** a separate service `daten-rechte` sets up
  `./data`; `BRICKINV_CHOWN=never` requires that the mount belongs to
  `brickinv`.
- **Migration role separated** ([Migration role](#migrationsrolle)):
  `sh scripts/ops/separate-roles.sh`.
- **Caddy as a signed image** ([Images](#image-digest)): `CADDY_IMAGE` in `.env`.
- **System role (0112)** and **web system role (0119)**: new password files,
  created by `check-image.sh`; whoever builds themselves calls `setup-secrets.sh`.
- **`UPSTREAM_PROXY` mandatory**; proxy networks only small or confirmed
  ([Proxy](#vorgelagerter-proxy)).
<a id="runde-25"></a>
- **Privileges of the runtime role (0114–0118, 0121–0123):** password hashes,
  sessions, writing into `users`, `global_settings` and the administration log only
  via the system role. Own tools with the runtime role switch over; without
  Docker run `postgres/app-role.sh` once.
- **`brickinv` fixed at UID 101 / GID 102:** if `./data` belongs to another UID and
  root in the container cannot change it (NFS, SMB/CIFS), run
  `chown -R 101:102` once on the host ([Owner of the data](#eigentuemer-der-daten)).
- **Schema, contract, environment variables in English (0124, 0127):** the configuration still accepts old
  variable names and reports them as renamed.
- **API v1 removed (0143):** only `/api/v2`; switch own scripts and
  Caddyfile rules over. Update server and app together.
- **Step-up:** email, password, second factor and account deletion require
  a fresh proof; older apps receive 400.
- **HSTS:** `includeSubDomains` only with `HSTS_INCLUDE_SUBDOMAINS=1`, `preload` only with
  `HSTS_PRELOAD=1` (recommended for a public own domain, requires both).
<a id="englische-namen"></a>
- **All settings in `.env`, English names:** `compose.yaml` passes every
  setting from `.env` on to the services (complete list in
  `.env.example`), the folders too: `APP_DATA_DIR`, `PG_DATA_DIR`, `SECRETS_DIR`,
  `DATA_KEY_DIR`, `CADDY_DIR`. Whoever has adjusted `compose.yaml` for paths or
  settings so far now enters them in `.env` and takes
  `compose.yaml` unchanged. **Replace `compose.yaml` and `Caddyfile` only together**
  (`git pull` does that): Caddy now reads `UPSTREAM_PROXY`,
  `BRICK_TLS_ISSUER`, `BRICK_TLS_OPTIONS` and `BRICK_OWN_CA`. New names, the
  old ones remain valid: `UPSTREAM_PROXY` (`VORGELAGERTER_PROXY`, value `none`
  instead of `keiner`), `CA_WITHOUT_NAME_CONSTRAINTS=yes` (`CA_OHNE_NAMENSBESCHRAENKUNG=ja`),
  `BRICK_TLS=internal` (`intern`), `SECRETS_DIR` (`GEHEIMNIS_ORDNER`),
  `PG_DATA_DIR` (`PGDATEN_ORDNER`), `ENV_FILE` (`ENV_DATEI`), for the scripts
  `BACKUP_AGE_RECIPIENTS(_FILE)`, `BACKUP_PLAINTEXT=yes`, `BACKUP_AGE_IDENTITY`,
  `./backup-recipients.txt`, `CA_DIR`, `ROOT_KEY_TARGET`, `RENEW=1`. The
  scripts now also read their settings from `.env`. An `APP_DATA_DIR`
  not named `data` needs GNU tar for backup and restore;
  the archive still contains `data/`, and old backups can still be restored.
  New for an own proxy instead of Caddy: `CADDY_ENABLED=0`,
  `BRICK_NETWORK_NAME`, `BRICK_SUBNET`, `PROXY_IP` (README.md, “Own proxy
  instead of Caddy”). `UPSTREAM_PROXY` is now checked by Caddy's start script instead of
  `docker compose`: if it is missing, Caddy does not start and says in the log what is missing.
- **This version:**
  - **Mail on sign-in from a new device (0151):** the database creates a notice for
    every new browser session and every new app token; the service
    `jobs` sends it (job `sign_in_notices`, every two minutes). Nothing to
    do with Docker: `db-grants` grants the privileges after the migration. Without Docker
    run `postgres/app-role.sh` after the migration. Existing accounts count
    as already signed in: the first sign-in of every browser after the update sends
    a mail (afterwards the database knows its device cookie). Without a mail server
    the notice is in the administration log (`new_device_unmailed`). Own tools
    that want to write `known_devices` or `sign_in_notices` as the runtime or system role
    may not do so; a replaced token can no longer be extended
    backwards. Check:

    ```bash
    docker compose exec postgres psql -U brickinventory -d brickinventory -c \
      "SELECT r, has_table_privilege(r, 'sign_in_notices', 'DELETE') AS loeschen, has_function_privilege(r, 'confirm_known_device(text,text)', 'EXECUTE') AS geraet FROM unnest(ARRAY['brickinventory_app', 'brickinventory_system_web', 'brickinventory_system']) r"
    ```

    Expected: `loeschen` (delete) `f` everywhere, `geraet` (device) `t` only for the two system roles.
  - **The database verifies the account (0150), new jobs role**
    ([Jobs role](#jobsrolle)): before the update run `sh scripts/ops/check-image.sh`
    (creates `./secrets/db_jobs_password`; whoever builds themselves:
    `sh scripts/ops/setup-secrets.sh`), then `docker compose up -d`. Whoever has
    adjusted `compose.yaml` takes over for `postgres` and `db-rolle`
    `DB_JOBS_PASSWORD_FILE` including the secret `db_jobs_password` and for `jobs`
    `PGUSER: brickinventory_jobs` with `PGPASSWORD_FILE:
    /run/secrets/db_jobs_password`; otherwise `jobs` does not start. Without Docker:
    `postgres/app-role.sh` with `DB_JOBS_PASSWORD`, the jobs process as
    `brickinventory_jobs`. Own tools that set `set_config('app.account', …)` as the runtime role
    no longer see account rows; they
    use the system role or the owner. The runtime role
    `brickinventory_app` no longer creates temporary tables.
  - **Own PostgreSQL image** ([PostgreSQL image](#postgres-image)):
    `compose.yaml` requires `POSTGRES_IMAGE` and does not start without it. Run
    `sh scripts/ops/check-image.sh` once, then `docker compose up -d`. The
    data folder `./pgdata18` stays; the mount of
    `./postgres/app-role.sh` is dropped, the script comes from the image. Whoever has
    adjusted `compose.yaml` takes over `POSTGRES_IMAGE`, `build:` and the
    new service `db-grants`. Built yourself: `POSTGRES_IMAGE=brickinventory-postgres:lokal`.
  - **Privileges after the migrations** ([db-grants](#rechte-nach-migration)): without
    Docker run `postgres/app-role.sh` once more after `node dist/startup/migrate.js`,
    otherwise the app does not start. Own tools with the
    runtime role no longer read `email_revert_*` in `users` (as intended since 0140;
    the script used to give the columns back on every run).
  - The JSON log line now uses `time`, `level`, `message`, `pid`,
    `rid`, `context` (previously `zeit`, `stufe`, `kontext`). Switch log tools and
    filters that read the old keys.
  - The server keeps `Idempotency-Key`s for 72 instead of 24 hours, longer than the
    app retries (`shared/idempotency.json`). Nothing to do.
  - **Data key in `./keys/data-key`** instead of `./schluessel/datenschluessel`
    ([Key folder](#schluessel-ordner)): before the start `mv schluessel keys`
    or `DATA_KEY_DIR=./schluessel` in `.env`. An own compose file with
    `/app/schluessel` and an explicit `DATA_KEY_FILE` keeps running unchanged.
