# Services in `compose.yaml`

*[Deutsch](COMPOSE.de.md) · English*

`compose.yaml` stays unchanged at the operator's site; every setting goes through `.env`
(`.env.example`). This page says what every service does and why it is built that way; the
comments in `compose.yaml` refer here.

## Overview

| Service | Image | Runs | Task |
|---|---|---|---|
| `postgres` | official, `postgres:18-alpine` | permanently | database, only in the internal network `db-net` |
| `db-roles` | `BRICK_IMAGE` | once per `up` | creates or adjusts the database roles (`dist/startup/databaseRoles.js` with `postgres/app-role.sql`), before the migrations |
| `keys` | `BRICK_IMAGE` | once per `up` | prepares `./keys` and checks the data key (the secret `data_key`); it creates one only where no secret is set (`create-keys.sh`) |
| `data-permissions` | `BRICK_IMAGE` | once per `up` | hands `./data` over to `brickinv` (`data-permissions.sh`) |
| `migration` | `BRICK_IMAGE` | once per `up` | base schema at the first start, afterwards open migrations (`dist/startup/migrate.js`) |
| `db-grants` | `BRICK_IMAGE` | once per `up` | the same step after the migrations ([Privileges after the migrations](UPGRADE.md#rechte-nach-migration)) |
| `app` | `BRICK_IMAGE` | permanently | answers requests (`ROLE=web`) |
| `jobs` | `BRICK_IMAGE` | permanently | works through the job table (`ROLE=jobs`), accepts no requests |

Order at start: `keys` → `data-permissions` and `postgres` → `db-roles`;
after both `migration` → `db-grants` → `app` and `jobs`. HTTPS is done by your own reverse proxy in front of `app` at the
fixed address `PROXY_IP`; it is not part of this file (README.md, “Reverse proxy”).

## One-off services

Every one-off service has exactly the privileges of its step and ends afterwards; `app`
and `jobs` then run without root and without any capability.

- `keys` sees `./keys` writable and `./data` read-only, without a network. The data key
  itself is the secret `./secrets/data_key` from `setup-secrets.sh`; an own compose file without this secret gets
  it here, once (32 random bytes, base64, readable only by `brickinv`). It
  renames an old `datenschluessel` and creates no new one as long as `./data`
  already contains data ([Data key](UPGRADE.md#schluessel-ordner)).
- `data-permissions` sees only `./data`, without a network. It repairs owner,
  marker and sub-folders (`BRICKINV_CHOWN`). A symlink that a bug in
  the app leaves there leads `chown` at most into the read-only image.

They are deliberately not merged. `keys` and `data-permissions` do run
with the same image as root, but a common service would see `./keys` and
`./data` writable at the same time; `test/ops/compose-hardening.test.js` pins that
`data-permissions` sees only `./data`. `db-roles` and `db-grants` are the same
step before and after the migrations; they come from the app image, so the roles always match the migrations.

## Database roles

`brickinventory` is the superuser of the database and known only to `postgres`, `db-roles`
and `db-grants`. Database and tables belong to `brickinventory_migration`
(service `migration`). `app` connects as `brickinventory_app` and may only
read and write rows of the accounts whose session or token it shows the database;
`jobs` as `brickinventory_jobs` (the same rows, and it may name the account
of a job). For work across accounts `jobs` additionally uses
`brickinventory_system_jobs` (table privileges of the system role, other accounts' rows only via the policy
`system_jobs` on the tables that jobs need), `app` uses `brickinventory_system_web` (no table
with row security, accounts and access only via the owner's `sys_*` functions). Neither of them has `BYPASSRLS`; no service
receives the old system role `brickinventory_system` any more. Every password lies as a
file in `./secrets/` (`SECRETS_DIR`) and goes only to the services that need it
([Database roles](UPGRADE.md#eigene-datenbankrolle)).

<a id="alte-namen"></a>
<a id="alte-dienstnamen"></a>
## Old names

Until December 2026 services and files at the operator's site carried German
names. An existing installation keeps running with them:

| Old | New | Fallback |
| --- | --- | --- |
| Services `schluessel`, `daten-rechte`, `caddy-rechte`, `db-rolle` | `keys`, `data-permissions`, none (Caddy is gone), `db-roles` | old names as services in the profile `legacy-names` that never start |
| Folder `./geheimnisse` | `./secrets` (only the default of `compose.yaml`) | the folder stays where it is; `check-image.sh`/`setup-secrets.sh` enter `SECRETS_DIR=./geheimnisse` into `.env` |
| Variable `GEHEIMNIS_ORDNER`, `PGDATEN_ORDNER` | `SECRETS_DIR`, `PG_DATA_DIR` | `${NEW:-${OLD:-…}}` in `compose.yaml` |

An own Compose file following the old pattern (old service and container names,
`./geheimnisse/…`, `./schluessel`, its own Caddy)
keeps running with the scripts of this version: they rename nothing at the operator's
site, and the images keep their paths (`/app/schluessel` has a fallback
in `docker-entrypoint.sh`). `test/ops/old-compose-file.test.js` checks this.
The exception is a file that takes the database from `POSTGRES_IMAGE`: `check-image.sh` refuses it
([UPGRADE](UPGRADE.md#eigenes-postgres-image)).

The old service names exist only so that an own override file that names an
old name still loads; without them Compose would abort with “service has neither
an image nor a build context”. Whatever such a file configures there no longer
takes effect: switch to the new names. The scripts in the
containers (`create-keys.sh`, `data-permissions.sh`) still log in German, those of `scripts/ops` in English. `test/ops/compose-legacy-names.test.js`,
`compose-env-settings.test.js`, `secrets-set-up.test.js`, `image-check.test.js`
and `old-compose-file.test.js` check the fallbacks.
