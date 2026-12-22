# PostgreSQL 16 → 18

*[Deutsch](POSTGRES-18.de.md) · English*

**Read this completely before you start.** The way is unspectacular, but merely
swapping the image tag destroys nothing and does not work either — the
container starts with an error message and does not touch the old data.

## Why it is not simple

Two things at the same time:

1. **The data format of a major version is never directly readable.** This applies to
   every PostgreSQL jump, also 16 → 17.
2. **From version 18 the official Docker image changed its storage location.**
   The data now lies in a version-specific sub-directory
   (`/var/lib/postgresql/18/docker`), and the parent directory
   `/var/lib/postgresql` is mounted instead of `/var/lib/postgresql/data` as before.
   That is why `compose.yaml` now says `./pgdata18:/var/lib/postgresql`.
   The change makes future jumps (18 → 19 → 20) with `pg_upgrade`
   considerably easier — this one here is the price for it.

If the version 18 image finds old data in the old location, it deliberately refuses to start
instead of overwriting anything.

## Your old directory stays untouched

`./pgdata` (version 16) is not touched. The new instance writes to
`./pgdata18`. If something goes wrong, the fallback is: restore the old `compose.yaml`,
`docker compose up -d` — and you are back on 16.

Delete `./pgdata` only once the new instance has been running cleanly for a few days.

---

## Procedure

### 1. Take a backup (with the 16 container STILL RUNNING)

This is the most important step. `pg_dumpall` takes databases, roles and
passwords along — `pg_dump` alone would not.

```bash
cd /path/to/brickinventory

# Check that the old instance is running
docker compose ps postgres

# Complete dump
docker compose exec -T postgres \
  pg_dumpall -U brickinventory > pg16-dump.sql

# Plausibility: should be clearly more than a few KB
ls -lh pg16-dump.sql
tail -5 pg16-dump.sql        # must end with "PostgreSQL database cluster dump complete"
```

If the file does not end with this line, the dump is incomplete — **do not
continue**, but look into the cause (usually too little disk space).

### 2. Stop everything

```bash
docker compose down
```

### 3. Install the new version

Unpack the new ZIP over your directory (or pull the commit). The
`compose.yaml` in it is already set to PostgreSQL 18 with the new
mount path; today via the own image `POSTGRES_IMAGE` (`Dockerfile.postgres`,
base `postgres:18-alpine`, see UPGRADE.md#postgres-image).

If you maintain your `compose.yaml` yourself, it is exactly two lines:

```yaml
    image: postgres:18-alpine          # was: postgres:16-alpine
    volumes:
      - ./pgdata18:/var/lib/postgresql  # was: ./pgdata:/var/lib/postgresql/data
```

### 4. Start only the database

The app stays off for now — otherwise it would create its schema in an empty database
and get in your way when restoring.

```bash
docker compose up -d postgres

# Wait until it is ready
docker compose logs -f postgres      # stop at "database system is ready to accept connections"
```

### 5. Restore the dump

```bash
cat pg16-dump.sql | docker compose exec -T postgres psql -U brickinventory -d postgres
```

A few messages such as `role "brickinventory" already exists` are normal — the
image already created the role during initialisation. Real errors are recognisable
by `ERROR:` together with `relation` or `syntax`.

Cross-check:

```bash
docker compose exec -T postgres psql -U brickinventory -d brickinventory \
  -c "SELECT count(*) FROM sets;  SELECT count(*) FROM parts;  SELECT version();"
```

The numbers must match what you saw in the app before. If
not: repeat steps 2–5, nothing is lost — `./pgdata` is still there.

### 6. Start the app

```bash
docker compose up -d
docker compose logs -f app
```

In the log you should see:

```
✅ Schema aktuell (…)  —  or the one-off migration
✅ Trigramm-Indizes für die Katalogsuche vorhanden
[img-migrate] Bilder nach data/images/ verschoben: …
```

### 7. Clean up — after a few days at the earliest

```bash
rm -rf ./pgdata          # the old version 16 storage
rm pg16-dump.sql         # or move it to the backup directory
```

---

## What you should check afterwards

- **Sign in** and look at a few sets in the gallery (do images load?)
- **Catalogue search** with a search term — it is now trigram-indexed and
  should be noticeably faster than before
- **Android app** synchronise once
- **Finances** open them — an incomplete dump is most likely to show there

## If something hangs

| Symptom | Cause |
|---|---|
| `these Docker images are configured to store database data in a format which is compatible with "pg_ctlcluster"` | The mount still points to `/var/lib/postgresql/data`. Correct the path in `compose.yaml`. |
| App reports `relation "sets" does not exist` | The dump was not restored or went into the wrong database. Repeat step 5. |
| `pg_dumpall` file is tiny | The old container was not running. `docker compose up -d postgres` with the OLD compose.yaml, then again. |
| Catalogue search reports `pg_trgm nicht verfügbar` (not available) in the log | Privileges are missing. The app still runs, only without the search index. |

## Note on future jumps

From now on the way is easier: because the parent directory is mounted,
`pg_upgrade --link` can hard-link the files at 18 → 19 instead of copying them.
A dump and restore like here is then no longer necessary.
