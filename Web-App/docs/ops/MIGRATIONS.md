# Migrations and backup

*[Deutsch](MIGRATIONS.de.md) · English*

How the schema changes and what is backed up beforehand. For the course of an
update see [UPGRADE.md](UPGRADE.md), for a change of the PostgreSQL major version
[POSTGRES-18.md](POSTGRES-18.md).

## Forward only

- A migration is a file `NNNN-name.sql` in `db/migrations/`; it runs exactly
  once, in name order, in one transaction (`db/migrate.ts`). Exception:
  [indexes without locking](#indizes-ohne-sperre).
- There are **no backward migrations**. An error is fixed with a new,
  higher migration. Reason: a `down` would have to reshape data that has
  been written in the meantime; untested, it is more dangerous than no way back.
- An applied migration is never changed again. `schema_migrations` holds
  a checksum per file (column `checksum`, in older installations `pruefsumme`: `db/migrate.ts` renames it on the first run); if the file deviates, the start aborts.
- Only the migration role may change the schema: the service `migration`
  (`startup/migrate.ts`) applies the migrations and ends; `app` and `jobs`
  wait for it and run with a role without schema privileges.

<a id="nummern"></a>
## Numbers

- The number has four digits and determines the order; the name after it is English
  (older files keep their German name, it is stored in `schema_migrations`).
- **Gaps are allowed and stay.** A number is never assigned twice, not even
  that of a discarded or renamed migration: a database that has already applied it
  would otherwise take a new file with the same number for the same one or reject it as
  changed. Existing gaps (such as 0128–0134) are such cases
  or room for parallel branches.
- **Parallel branches** take a number with some distance above the highest on `main`. Whoever merges
  last checks that their number lies above the highest applied one, and renumbers
  otherwise *before* the merge — never after a release.
- A number below the highest already published one would never have
  run on large installations: `db/migrate.ts` does apply every missing file, but a migration
  inserted later changes a schema that newer ones have already built on.

<a id="je-fassung"></a>
## Bundled per version

Every image of `main` is published (`latest`); a migration on `main` therefore counts as
applied and is no longer merged. Bundling happens before and after:

- **In the branch:** a pull request brings at most one migration per topic (plus at most one
  file for [indexes without locking](#indizes-ohne-sperre)). Whatever turns the same object several times in the branch
  (create, rename, delete again) becomes one file before the merge.
- **Per version:** the migrations between two versions form one block. The version's entry
  in [UPGRADE.md](UPGRADE.md#brechende-schritte-je-fassung) and in the CHANGELOG names the
  numbers (for example “migrations 0250–0256”), the slow ones among them (large tables, indexes) and whether
  one of them requires something by hand.
- **No removal between versions:** a column that a version removes is already unused in the
  previous one; the removal itself comes at the earliest with the next version, so that a
  web process of the old version keeps running during the update.

<a id="indizes-ohne-sperre"></a>
## Indexes without locking

`CREATE INDEX` locks writes to the table until the index is built; on a large
table (parts, price history, log) that means minutes during which requests hang. A new
index on an existing table with data is therefore created in a **separate file** whose
first line reads:

```sql
-- migrate: without-transaction
CREATE INDEX CONCURRENTLY IF NOT EXISTS parts_by_storage ON parts (user_id, storage_id);
```

- `db/migrate.ts` runs such a file without a transaction, statement by statement, with
  the same deadlines as otherwise, and records it only afterwards.
- It contains **only** `CREATE [UNIQUE] INDEX CONCURRENTLY IF NOT EXISTS`, `DROP INDEX
  CONCURRENTLY IF EXISTS` and `REINDEX … CONCURRENTLY`; the start rejects everything else. This way
  every statement can be repeated if the run aborts between two.
- An aborted build leaves an invalid index that `IF NOT EXISTS` would otherwise keep
  forever: the runner removes it before the next attempt and builds again.
- `CONCURRENTLY` in an ordinary file aborts with a hint about this line.
- An index on a **new** table (created in the same step) does not need this and stays in
  the ordinary file.

Checked: `test/db/migration-without-transaction-db.test.js`.

## Cutting off old migrations (once a year)

New installations load `db/base.sql` (an image of the first N migrations) and
apply only the newer ones; existing ones only need the files from their state on.
Older files therefore only remain in the tree for very old databases. Rule:

1. **Cut-off:** with the first version in January, `MINIMUM_VERSION` in
   `db/schemaStart.ts` moves to the newest migration of a version that is at least
   twelve months old. An older database then does not start and names the
   intermediate step (`checkMinimumVersion`).
2. **Image:** `db/base.sql` must contain the cut-off. Regenerate it with
   `npm run build && npm run schema:snapshot` (with the `pg_dump` of the version named
   in the header; `schema-base-db` only compares with the same one). `pg_dump`
   takes no privileges along (`--no-privileges`): all privileges for the roles from
   `postgres/app-role.sh` (runtime, system, web system and read role) are therefore granted
   by the script itself, on every run before and after the migrations
   (services `db-roles` and `db-grants`). This has applied since the image up to 0147.
   **New privileges for these roles belong in `postgres/app-role.sql`, not in a
   migration** (the shell script only reads the passwords and calls it) — for example a
   new table for the web system role as a row in `web_tables`, a new secret column in the list that the runtime role does not read in
   `users`. A migration that grants such privileges is not kept by the
   script on the next run. `base-grants-db` compares a
   database from the image with one that went through the migrations one by one,
   from `test/fixtures/base-until-0112.sql`. If the cut-off moves
   beyond 0112, the previous `db/base.sql` replaces this file before the
   new one is generated.
3. **Cutting off:** remove files before `MINIMUM_VERSION` with `git rm` and enter their
   checksums in `db/foldedMigrations.ts`. `db/migrate.ts` compares
   recorded migrations without a file with this list instead of with the file; a
   newer unknown one stops the start (older image on a newer schema). Last
   cut off: 0001–0049 (cut-off 0050, version 1.0.0).
4. **UPGRADE.md:** an entry under “Breaking steps” with the cut-off and
   the version for the intermediate step.
5. **Fallback names:** once the day from `LEGACY_NAMES_END`
   (`src/infra/configEnvironment.ts`) is reached, the fallbacks in the list in
   [UPGRADE.md](UPGRADE.md#ausweichnamen) are dropped in the same step; `db/migrate.ts`
   still rejects a database that is newer than the code
   (`refuseNewerSchema`), but not a cut-off older one.

`test/db/schema-base-db.test.js` keeps the rule: only files before the
cut-off may be missing, and the image must contain it.

## Two schema images

The two images are created with one command from a freshly built database
(`npm run build && npm run schema:snapshot`, `scripts/generate/schema-snapshot.js`) and
are never edited by hand:

| File | Purpose | From | Checked by |
|---|---|---|---|
| `db/base.sql` | is loaded: an empty database gets its schema up to the cut-off from it, afterwards only newer migrations run | `pg_dump` (schema and initial rows, without privileges) | `schema-base-db` (text equal to the output, gap-free sequence, cut-off contained), `base-grants-db` (same privileges, policies and initial rows as a database that went through the migrations one by one) |
| `db/schema-snapshot.sql` | is only read: the whole schema after all migrations in one place, for review and diff | catalogue queries (`schemaText`), independent of the `pg_dump` version | `schema-fresh-db` (“shows the schema that results”) |
| `db/foldedMigrations.ts` | is only checked: checksums of the migrations removed before the cut-off, so that `checkApplied` still recognises a changed history | entered by hand at the cut-off | `migration-checksum-db` |

A new migration thus changes `schema-snapshot.sql` (otherwise `schema-fresh-db` is
red), but not `base.sql`: that one only moves on at the yearly cut-off.

The text comparison of `base.sql` only runs with the `pg_dump` of the same
major version named in the header of the file, because `pg_dump` writes differently per major version;
otherwise `schema-base-db` skips it with a reason. `base.sql` is written with
`pg_dump` 18, the version of the CI (`.github/scripts/pg-client.sh`).
`REQUIRE_BASE_TEXT=1` is set there: if the CI raises the major version, the
comparison is red until `base.sql` has been generated with the new version. Locally with
version 16 it is skipped; `base.sql` is still loaded there
(`schema-snapshot.js` leaves out the `SET transaction_timeout` from `pg_dump` 17+).

Without a local `pg_dump` 18, generating works with the CI's image, without
installing anything on the host:

```sh
docker run -d --name pg18 --network host -e POSTGRES_USER=tester \
  -e POSTGRES_PASSWORD=tester -e POSTGRES_DB=cattest -e PGPORT=5433 \
  postgres:18-alpine@sha256:<digest from .github/workflows/web-ci.yml>
mkdir -p /tmp/pg18bin && printf '#!/bin/sh\nexec docker exec -i pg18 pg_dump "$@"\n' \
  > /tmp/pg18bin/pg_dump && chmod +x /tmp/pg18bin/pg_dump
npm run build && PATH=/tmp/pg18bin:$PATH \
  DATABASE_URL=postgres://tester:tester@127.0.0.1:5433/cattest npm run schema:snapshot
docker rm -f pg18
```

## Backup before every migration (automatic)

Before open migrations run, `db/migrate.ts` (`secureUserData`) copies all
tables with user data into a schema `pre_migration_<timestamp>` (older ones: `vor_migration_…`) of the same
database — in the same run, without intervention. The three most recent copies stay; older ones
are removed by the service `migration`. If the copy fails, no migration runs.

The copies are a way back for **data** (a migration reshaped rows
wrongly), not a backup of the installation: they lie in the same database
and are lost with it. They have row security without a policy; only the
system role and the owner read them.

## Backup of the installation (`scripts/ops/backup.sh`)

`scripts/ops/backup.sh` writes a `pg_dump` and `data/` encrypted to
`./backups/`. Before an update by hand or via cron (example in the header of the
script); `scripts/ops/restore.sh` restores it. The script runs on the
host against the service `postgres` (`docker compose exec`): the app image contains
no `pg_dump`, and a key for the encryption does not belong in the
container. The entrypoint therefore does not call it itself; the automatic
backup before migrations is the copy above.

## Checked

- `test/db/migration-backup-db.test.js`: copy before open migrations, deadline with
  held locks, only three copies stay.
- `test/ops/backup-restore-db.test.js`: dump with the options of `backup.sh`, restored into an
  emptied database; afterwards every table has the same row count
  (except sessions, counters and log, which deliberately come back empty). The
  web CI runs this test as a step of its own “Sicherung und Wiederherstellung” (backup and restore).
