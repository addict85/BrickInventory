#!/bin/sh
# ── Restore from a backup of scripts/ops/backup.sh ───────────────────────────────
#
# Usage:
#   ./scripts/ops/restore.sh backups/db_YYYY-MM-DD_HHMM.sql.gz [backups/data_YYYY-MM-DD_HHMM.tar.gz]
#   ./scripts/ops/restore.sh --keep-access …     for a move to another machine only
#
# A backup brings back what was revoked since: app tokens, device keys, pairing codes, guest sessions,
# invitations and announced administrator takeovers. They are ended while loading, so everyone signs in
# again; --keep-access leaves them, right only if nothing happened on the server since the backup.
#
# Encrypted backups (*.age, backup.sh with BACKUP_AGE_RECIPIENTS):
#   BACKUP_AGE_IDENTITY=/path/to/private/key ./scripts/ops/restore.sh backups/db_….sql.gz.age …
# Decrypted into a folder for the owner only, which disappears at the end.
#
# Without ON_ERROR_STOP psql reports exit 0 even for half a broken dump, and one
# believes to have restored. This script:
#   1. checks the dump's end marker BEFORE touching anything
#   2. asks once (the restore OVERWRITES the current state)
#   3. restores the dump as migration role in one transaction (ON_ERROR_STOP=1)
#   4. optionally unpacks data/ (images, instructions; they are NOT in the database)
#   5. runs the migration service and restarts app and jobs
# The confirmation takes "yes"; "ja" stays accepted for the owner's habit and older docs.
set -eu

DB_SERVICE="${DB_SERVICE:-postgres}"
APP_SERVICE="${APP_SERVICE:-app jobs}"
DB_MIGRATION_USER="${DB_MIGRATION_USER:-brickinventory_migration}"
DB_NAME="${PGDATABASE:-brickinventory}"

KEEP_ACCESS=no
if [ "${1:-}" = "--keep-access" ]; then KEEP_ACCESS=yes; shift; fi
DUMP="${1:-}"
DATA_TAR="${2:-}"

if [ -z "$DUMP" ] || [ ! -f "$DUMP" ]; then
  echo "Usage: $0 [--keep-access] backups/db_….sql.gz[.age] [backups/data_….tar.gz[.age]]" >&2
  exit 1
fi

confirmed() {
  read -r answer
  [ "$answer" = "yes" ] || [ "$answer" = "ja" ]
}

. "$(dirname "$0")/data-key-location.sh"
IDENTITY=$(setting BACKUP_AGE_IDENTITY BACKUP_AGE_IDENTITAET "")
DATA=$(app_data_dir)
RENAME=$(data_tar_rename "$DATA") || { echo "[restore] ERROR: nothing changed." >&2; exit 1; }

case "$DUMP$DATA_TAR" in
  *.age*)
    [ -n "$IDENTITY" ] || { echo "[restore] ERROR: *.age needs BACKUP_AGE_IDENTITY (private key)." >&2; exit 1; }
    umask 077
    WORK=$(mktemp -d)
    trap 'rm -rf "$WORK"' EXIT
    decrypt() {
      case "$1" in
        *.age) out="$WORK/$(basename "$1" .age)"
               "${AGE:-age}" -d -i "$IDENTITY" -o "$out" "$1" \
                 || { echo "[restore] ERROR: $1 could not be decrypted; nothing changed." >&2; exit 1; }
               echo "$out" ;;
        *) echo "$1" ;;
      esac
    }
    DUMP=$(decrypt "$DUMP")
    [ -z "$DATA_TAR" ] || DATA_TAR=$(decrypt "$DATA_TAR")
    ;;
esac

if [ "$KEEP_ACCESS" = yes ]; then REVOKE=/dev/null; else REVOKE="$(dirname "$0")/revoke-restored-access.sql"; fi
[ -r "$REVOKE" ] || { echo "[restore] ERROR: $REVOKE is missing; nothing changed." >&2; exit 1; }

# 1. Check the dump for completeness before anything is overwritten.
if ! gunzip -c "$DUMP" | tail -n 5 | grep -q 'PostgreSQL database dump complete'; then
  echo "[restore] ERROR: $DUMP is incomplete (end marker missing); aborted, nothing changed." >&2
  exit 1
fi
echo "[restore] dump end marker present: $DUMP"

# age encrypts but does not check who wrote: a planted dump could carry psql commands
# such as \! (shell in the Postgres container). Lines with a backslash outside the COPY
# data are refused here, the rest by psql itself (\restrict with its own key, below).
if gunzip -c "$DUMP" | awk '
  data { if ($0 == "\\.") data = 0; next }
  /^COPY .* FROM stdin;$/ { data = 1; next }
  /^\\(un)?restrict [A-Za-z0-9]+$/ { next }
  /^[ \t]*\\/ { print NR; exit }' | grep -q .; then
  echo "[restore] ERROR: $DUMP contains psql commands (lines with \\); not a dump of backup.sh, nothing changed." >&2
  exit 1
fi

# Check the archive before any change; only data/ is unpacked later.
if [ -n "$DATA_TAR" ]; then
  sh "$(dirname "$0")/check-archive.sh" "$DATA_TAR"
  echo "[restore] archive checked: $DATA_TAR"
fi

# 2. Ask once: this overwrites the current state.
if [ "$KEEP_ACCESS" = yes ]; then
  echo "[restore] --keep-access: every app, device, guest and announced takeover of the backup stays valid,"
  echo "[restore]   also what was revoked or cancelled since. Only for a plain move."
else
  echo "[restore] All accounts are signed out: apps, devices, guests, invitations and announced takeovers"
  echo "[restore]   of the backup end while it is loaded (--keep-access for a plain move)."
fi
printf '[restore] Database %s will be OVERWRITTEN with the state from %s. Continue? [yes/N] ' "$DB_NAME" "$DUMP"
confirmed || { echo "[restore] Aborted."; exit 1; }

# 3. Restore as migration role: functions, checks and triggers in the dump belong to it
#    and would run with superuser rights otherwise. Owner statements and DROP/COMMENT of
#    the extension (maybe the superuser's) are dropped outside the COPY data. -1 with
#    ON_ERROR_STOP: all or nothing. \restrict with a key the dump does not know: psql
#    then runs no backslash command, not even in the middle of a line.
echo "[restore] preparing roles …"
docker compose run --rm "${ROLLEN_SERVICE:-db-roles}"
echo "[restore] restoring the database …"
RESTRICT=$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')
# In the same transaction as the dump: the services stay connected and would accept a revived token at once.
{ gunzip -c "$DUMP" | awk -v key="$RESTRICT" '
  BEGIN { print "\\restrict " key }
  data { if ($0 == "\\.") data = 0; print; next }
  /^COPY .* FROM stdin;$/ { data = 1; print; next }
  /^\\(un)?restrict [A-Za-z0-9]+$/ { next }
  /^ALTER [A-Z ]+ [^\047;]+ OWNER TO [^\047;]+;$/ { next }
  /^DROP EXTENSION IF EXISTS [a-z_"]+;$/ { next }
  /^COMMENT ON EXTENSION [a-z_"]+ IS \047[^\047]*\047;$/ { next }
  { print }'; cat "$REVOKE"; } | docker compose exec -T "$DB_SERVICE" \
  psql -X -v ON_ERROR_STOP=1 -q -1 -U "$DB_MIGRATION_USER" "$DB_NAME"
echo "[restore] database restored."

# 4. Runtime data (images, instructions): optional, but without it gallery and
#    instruction list point nowhere until everything is loaded again.
if [ -n "$DATA_TAR" ]; then
  echo "[restore] runtime data from $DATA_TAR …"
  tar xzf "$DATA_TAR" --no-same-owner -C "$(dirname "$DATA")" ${RENAME:+--transform="s,^data,$RENAME,"} data
  echo "[restore] $DATA restored."
else
  echo "[restore] Note: no data archive given; images/instructions stay as they are."
fi

# The data key is not in the archive (see backup.sh). Without it the encrypted values
# of the dump can no longer be read, and the key service stops the restart.
# The Docker secret data_key (compose.yaml); an own compose file may still name the key folder.
KEY=$(data_key_source)
[ -f "$KEY" ] || KEY=$(data_key_file "$(data_key_dir)")
if [ ! -f "$KEY" ] && [ ! -f "$DATA/.datenschluessel" ]; then
  echo "[restore] ATTENTION: $KEY is missing. Before the restart put the" >&2
  echo "[restore]   separately saved file there (or set DATA_KEY); otherwise API keys," >&2
  echo "[restore]   SMTP password, voucher PINs and the second factor can no longer be read." >&2
  echo "[restore]   Without the file compose does not start app and jobs; never create a new one." >&2
  printf '[restore] Restart anyway? [yes/N] '
  confirmed || { echo "[restore] Finished without restart."; exit 1; }
fi

# 5. An older dump needs migrations, which only the migration role may run.
echo "[restore] migrations …"
docker compose run --rm "${MIGRATIONS_SERVICE:-migration}"

# 6. The role script once more, after the migrations as in `compose up` (db-grants): restored
#    and newly migrated tables get the rights of runtime, system, web system and read role.
#    Then app and jobs restart against the new state.
echo "[restore] adjusting roles …"
docker compose run --rm "${ROLLEN_SERVICE:-db-roles}"
echo "[restore] restarting app and jobs …"
# shellcheck disable=SC2086 # several services, split at spaces
docker compose restart $APP_SERVICE
echo "[restore] done."
echo "[restore] Everything about the accounts is as on the day of the backup. Valid again are:"
echo "[restore]   - passwords, second factors and passkeys from then, also ones changed or removed since"
echo "[restore]   - roles, deactivated accounts and household members from then"
echo "[restore]   - guest shares revoked since; their guests still need a new code from their mailbox"
echo "[restore] After a break-in set new passwords for all accounts, or have everyone do it, and check passkeys,"
echo "[restore]   members and shares."
