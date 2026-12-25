# Services in `compose.yaml`

*[Deutsch](COMPOSE.de.md) · English*

`compose.yaml` stays unchanged at the operator's site; every setting goes through `.env`
(`.env.example`). This page says what every service does and why it is built that way; the
comments in `compose.yaml` refer here.

## Overview

| Service | Image | Runs | Task |
|---|---|---|---|
| `postgres` | `POSTGRES_IMAGE` | permanently | database, only in the internal network `db-net` |
| `db-roles` | `POSTGRES_IMAGE` | once per `up` | creates or adjusts the database roles (`postgres/app-role.sh`), before the migrations |
| `keys` | `BRICK_IMAGE` | once per `up` | creates the data key `./keys/data-key` (`create-keys.sh`) |
| `data-permissions` | `BRICK_IMAGE` | once per `up` | hands `./data` over to `brickinv` (`data-permissions.sh`) |
| `migration` | `BRICK_IMAGE` | once per `up` | base schema at the first start, afterwards open migrations (`dist/startup/migrate.js`) |
| `db-grants` | `POSTGRES_IMAGE` | once per `up` | the same role script after the migrations ([Privileges after the migrations](UPGRADE.md#rechte-nach-migration)) |
| `app` | `BRICK_IMAGE` | permanently | answers requests (`ROLE=web`) |
| `jobs` | `BRICK_IMAGE` | permanently | works through the job table (`ROLE=jobs`), accepts no requests |
| `caddy-permissions` | `CADDY_IMAGE` | once per `up` | hands Caddy (10443:10443) its folders, the volume `ca-root` and the key of the own CA |
| `caddy` | `CADDY_IMAGE` | permanently | HTTPS in front of the app |

Order at start: `keys` → `data-permissions` and `postgres` → `db-roles`;
after both `migration` → `db-grants` → `app` and `jobs`; `caddy` after `app` and
`caddy-permissions`.

## One-off services

Every one-off service has exactly the privileges of its step and ends afterwards; `app`
and `jobs` then run without root and without any capability.

- `keys` sees `./keys` writable and `./data` read-only, without a network. It creates the
  key once (32 random bytes, base64, readable only by `brickinv`),
  renames an old `datenschluessel` and creates no new one as long as `./data`
  already contains data ([Data key](UPGRADE.md#schluessel-ordner)).
- `data-permissions` sees only `./data`, without a network. It repairs owner,
  marker and sub-folders (`BRICKINV_CHOWN`). A symlink that a bug in
  the app leaves there leads `chown` at most into the read-only image.
- `caddy-permissions` takes the Caddy image, not the official one: otherwise a
  second, unchecked Caddy binary would come into operation although only `chown` runs.

They are deliberately not merged. `keys` and `data-permissions` do run
with the same image as root, but a common service would see `./keys` and
`./data` writable at the same time; `test/ops/compose-hardening.test.js` pins that
`data-permissions` sees only `./data`. `db-roles` and `db-grants` are the same
script before and after the migrations. `caddy-permissions` needs a different image.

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

## Caddy

Three ways to the certificate for `BRICK_HOST`, chosen at start:

- an own CA restricted to `BRICK_HOST` in `CADDY_DIR/ca` (`scripts/ops/setup-ca.sh`);
- `BRICK_TLS=acme`: a public name with Let's Encrypt, without an own CA;
- `CA_WITHOUT_NAME_CONSTRAINTS=yes`: Caddy's own CA, valid on every device for every
  address — only explicitly, never as a silent fallback.

Without one of them Caddy does not start. Port 80 only redirects, `/ca.crt` is only available
via HTTPS, and the log names the fingerprint for comparison. Only `root.crt`
leaves Caddy: the loop in the start script (`caddy-entrypoint.sh`, mounted into the container) copies it into the volume `ca-root`,
which `app` sees only read-only. `CADDY_ENABLED=0` leaves out `caddy` and
`caddy-permissions`, for an own proxy in front of the app at `PROXY_IP`
(README.md, “Own proxy instead of Caddy”).

With a public certificate the Android app remembers, besides the root, also
the key of the server certificate (Android-App/docs/SECURITY.md, “New
server key under a public CA”). Every renewal with a new key therefore asks
once for the new fingerprint. Caddy keeps its key when
renewing (`reuse_private_keys`). Whoever fetches the certificate themselves in front of an own proxy
renews with the same key (certbot `--reuse-key`) or announces the
new one beforehand with `TLS_NEXT_SPKI` (UPGRADE.md#schluessel-ankuendigen); then the app switches
without asking. A signed-in app also accepts a key the server proves itself
(`TLS_PROOF_ADDRESS`, UPGRADE.md#server-nachweis). With the own CA the root is pinned; there no
renewal asks.

<a id="alte-namen"></a>
<a id="alte-dienstnamen"></a>
## Old names

Until December 2026 services, volume and files at the operator's site carried German
names. An existing installation keeps running with them:

| Old | New | Fallback |
| --- | --- | --- |
| Services `schluessel`, `daten-rechte`, `caddy-rechte`, `db-rolle` | `keys`, `data-permissions`, `caddy-permissions`, `db-roles` | old names as services in the profile `legacy-names` that never start |
| Volume key `ca-wurzel` | `ca-root` | `name:` points to the existing Docker volume `<project>_ca-wurzel`; the old key stays for override files |
| Folder `./geheimnisse` | `./secrets` (only the default of `compose.yaml`) | the folder stays where it is; `check-image.sh`/`setup-secrets.sh` enter `SECRETS_DIR=./geheimnisse` into `.env` |
| Variable `GEHEIMNIS_ORDNER`, `PGDATEN_ORDNER` | `SECRETS_DIR`, `PG_DATA_DIR` | `${NEU:-${ALT:-…}}` in `compose.yaml` |
| `caddy/ca/zwischen.key`, `zwischen-kette.crt`, `zwischen.crt` | `intermediate.key`, `intermediate-chain.crt`, `intermediate.crt` | `setup-ca.sh` creates the old names as hard links to the same files; Caddy's start script takes the old ones as long as `intermediate.key` is missing |
| Paths in the container `/ca-wurzel`, `/ca-eigen` | `/ca-root`, `/ca-own` | none needed: only inside `compose.yaml` |

An own Compose file following the old pattern (old service and container names,
`./geheimnisse/…`, `./schluessel`, `caddy/ca/zwischen.*`, volume `ca-wurzel`)
keeps running with the scripts of this version: they rename nothing at the operator's
site, and the images keep their paths (`/app/schluessel` has a fallback
in `docker-entrypoint.sh`). `test/ops/old-compose-file.test.js` checks this.

The Docker volume keeps its name `<project>_ca-wurzel` also on new
installations: Compose cannot check whether one already exists, and a new
volume would leave the old one orphaned.

The old service names exist only so that an own override file that names an
old name still loads; without them Compose would abort with “service has neither
an image nor a build context”. Whatever such a file configures there no longer
takes effect: switch to the new names. The log lines of the scripts are
user-facing text and stay German. `test/ops/compose-legacy-names.test.js`,
`compose-env-settings.test.js`, `secrets-set-up.test.js`, `image-check.test.js`,
`ca-own-root.test.js` and `old-compose-file.test.js` check the fallbacks.
