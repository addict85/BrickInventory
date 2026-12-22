#!/bin/sh
# ── Backup of the database and the runtime data ─────────────────────────────
#
# A real pg_dump while running (transactionally consistent) plus data/ as a tar:
# copying ./pgdata under a running Postgres gives an inconsistent copy that only
# shows its worthlessness when restoring.
#
# Usage:
#   ./scripts/ops/backup.sh                  → into ./backups/
#   ./scripts/ops/backup.sh /path/to/target  → there
#
# Cron example (daily at 3, in root's crontab; the service writes files readable
# only for itself, see UPGRADE.md#backup-vollstaendig):
#   0 3 * * * cd /opt/brickinventory && ./scripts/ops/backup.sh >> backup.log 2>&1
#
# A backup is a SECRET: the dump holds all password hashes and, encrypted, API keys,
# SMTP password, voucher numbers and PINs and the second factor. Files and folder are
# readable for the owner only (umask 077), and an open target is reported.
#
# The data key (keys/data-key or DATA_KEY_DIR, data/.datenschluessel on older
# installations) never goes into the archive: next to the dump it would make the
# encryption worthless. BACKUP_KEY_TARGET=<folder elsewhere> stores it there as data-key
# (BACKUP_SCHLUESSEL_ZIEL is the older name and stays accepted).
#
# Encrypted by default: recipients (public age keys, age1…) from
# ./backup-recipients.txt (one per line), BACKUP_AGE_RECIPIENTS_FILE or
# BACKUP_AGE_RECIPIENTS, from the environment or .env. Only *.age files are written; the
# private key is needed only by restore.sh (BACKUP_AGE_IDENTITY) and does not belong on
# this machine. Without a recipient nothing is backed up, unless BACKUP_PLAINTEXT=yes says so
# explicitly (UPGRADE.md#backup-empfaenger).
set -eu
umask 077

AGE="${AGE:-age}"
ENCRYPT=""
. "$(dirname "$0")/data-key-location.sh"
# Settings from the environment or .env; the German names from before still count.
RECIPIENTS=$(setting BACKUP_AGE_RECIPIENTS BACKUP_AGE_EMPFAENGER "")
RECIPIENTS_FILE=$(setting BACKUP_AGE_RECIPIENTS_FILE BACKUP_AGE_EMPFAENGER_DATEI "")
PLAINTEXT=$(setting BACKUP_PLAINTEXT BACKUP_KLARTEXT "")
if [ -z "$RECIPIENTS" ] && [ -z "$RECIPIENTS_FILE" ]; then
  if [ -f ./backup-recipients.txt ]; then RECIPIENTS_FILE=./backup-recipients.txt
  elif [ -f ./backup-empfaenger.txt ]; then RECIPIENTS_FILE=./backup-empfaenger.txt
  fi
fi
DATA=$(app_data_dir)
DATA_PARENT=$(dirname "$DATA")
DATA_BASE=$(basename "$DATA")
RENAME=$(data_tar_rename "$DATA") || { echo "[backup] ERROR: nothing backed up." >&2; exit 1; }
if [ -n "$RECIPIENTS" ] || [ -n "$RECIPIENTS_FILE" ]; then
  command -v "$AGE" >/dev/null 2>&1 || { echo "[backup] ERROR: age is missing (apt install age); nothing backed up." >&2; exit 1; }
  if [ -n "$RECIPIENTS_FILE" ]; then
    [ -r "$RECIPIENTS_FILE" ] || { echo "[backup] ERROR: $RECIPIENTS_FILE is not readable." >&2; exit 1; }
  fi
  ENCRYPT=1
elif [ "$PLAINTEXT" = yes ] || [ "$PLAINTEXT" = ja ]; then
  echo "[backup] WARNING: not encrypted (BACKUP_PLAINTEXT=yes); the dump holds accounts, password hashes and sessions." >&2
else
  echo "[backup] ERROR: no recipient for the encryption; nothing backed up." >&2
  echo "[backup]   On ANOTHER machine: age-keygen -o backup-schluessel.txt; put the public" >&2
  echo "[backup]   key (age1…) into ./backup-recipients.txt here (UPGRADE.md#backup-empfaenger)." >&2
  echo "[backup]   Unencrypted only explicitly: BACKUP_PLAINTEXT=yes" >&2
  exit 1
fi
# Plain text never reaches the target: the data runs straight into age, which writes
# only <file>.part until the rename. The private work folder (mktemp -d, 0700) holds
# only the end of the dump for the check of the end marker.
SUFFIX=""; [ -z "$ENCRYPT" ] || SUFFIX=".age"
WORK=$(mktemp -d)
PART=""
trap 'rm -rf "$WORK"; [ -z "$PART" ] || rm -f "$PART"' EXIT
trap 'exit 1' HUP INT TERM
write_to() {
  if [ -z "$ENCRYPT" ]; then cat > "$1"
  elif [ -n "$RECIPIENTS_FILE" ]; then "$AGE" -R "$RECIPIENTS_FILE" -o "$1"
  else "$AGE" -r "$RECIPIENTS" -o "$1"
  fi
}
finish() {
  [ -s "$PART" ] || { echo "[backup] ERROR: $1 is empty." >&2; exit 1; }
  mv "$PART" "$1"
  PART=""
  echo "[backup] saved → $1"
}

# The service creates its files readable only for itself (umask 077). Under another
# user they would be missing from the archive, and that only shows when restoring.
if [ -d "$DATA" ]; then
  UNREADABLE=$( { find "$DATA" \( -path "$DATA/img_proxy_cache" -o -path "$DATA/export-tmp" -o -path "$DATA/.datenschluessel" -o -path "$DATA/admin-startpasswort.txt" \) -prune -o -type f -print 2>"$WORK/find" \
                | while IFS= read -r f; do [ -r "$f" ] || { echo "$f"; break; }; done; sed -n 1p "$WORK/find"; } | sed -n 1p)
  if [ -n "$UNREADABLE" ]; then
    echo "[backup] ERROR: data/ is not completely readable ($UNREADABLE); nothing backed up." >&2
    echo "[backup]   Run as root or with the UID of the service (UPGRADE.md#backup-vollstaendig)." >&2
    exit 1
  fi
fi

TARGET="${1:-./backups}"
STAMP="$(date +%Y-%m-%d_%H%M)"
KEEP_DAYS=$(setting BACKUP_KEEP_DAYS "" 30)

# Service names from compose.yaml
DB_SERVICE="${DB_SERVICE:-postgres}"
DB_USER="${PGUSER:-brickinventory}"
DB_NAME="${PGDATABASE:-brickinventory}"

mkdir -p "$TARGET"
# Only reported, not changed: the target may be a shared drive. ls instead of
# find -perm, whose spelling differs between GNU, BusyBox and macOS.
case "$(ls -ld "$TARGET")" in
  ???????---*) ;;
  *) echo "[backup] Warning: $TARGET is accessible to other users; the backup holds password hashes and personal data (chmod 700 \"$TARGET\")" >&2 ;;
esac

DB_FILE="$TARGET/db_$STAMP.sql.gz$SUFFIX"
echo "[backup] database → $DB_FILE"
# --clean --if-exists: the dump restores into an existing database without emptying it
# by hand. Sessions, login counters, log lines and the copies from before migrations
# need no restore; in the dump they would only outlive their deadline.
DUMP_OPTIONS="--clean --if-exists --exclude-table-data=user_sessions --exclude-table-data=rate_limit_attempts --exclude-table-data=app_logs --exclude-schema=vor_migration_* --exclude-schema=pre_migration_*"
PART="$DB_FILE.part"
# Options split at spaces but without file name globbing (the * is for pg_dump). awk
# passes the dump through and keeps only the last lines for the end marker: no named
# pipe with a background process whose open could wait forever.
set -f
docker compose exec -T "$DB_SERVICE" \
  pg_dump $DUMP_OPTIONS -U "$DB_USER" "$DB_NAME" \
  | awk -v tail="$WORK/end" '{ print; z[NR % 5] = $0 } END { for (i = NR - 4; i <= NR; i++) if (i > 0) print z[i % 5] > tail }' \
  | gzip | write_to "$PART"
set +f

# POSIX sh has no pipefail: if pg_dump fails, gzip and age still finish. A complete
# dump always ends with this marker; without it the trap removes the half file.
if ! grep -q 'PostgreSQL database dump complete' "$WORK/end" 2>/dev/null; then
  echo "[backup] ERROR: the dump is incomplete (end marker missing); nothing backed up." >&2
  exit 1
fi
finish "$DB_FILE"

DATA_FILE="$TARGET/data_$STAMP.tar.gz$SUFFIX"
echo "[backup] runtime data → $DATA_FILE"
# admin-startpasswort.txt is the start password's place before it moved to keys/
# (compat: start-password-in-data).
# img_proxy_cache is a pure cache, export-tmp holds downloads in progress; whoever does not want to back up the images
# (data/images) adds them to the exclusions as well.
PART="$DATA_FILE.part"
# Without pipefail a file carries tar's status out of the pipe.
{ tar czf - -C "$DATA_PARENT" ${RENAME:+--transform="s,^$RENAME,data,"} \
    --exclude="$DATA_BASE/img_proxy_cache" --exclude="$DATA_BASE/export-tmp" --exclude="$DATA_BASE/.datenschluessel" \
    --exclude="$DATA_BASE/admin-startpasswort.txt" \
    --exclude="$DATA_BASE/.last-backup" "$DATA_BASE" || echo $? > "$WORK/tar"; } \
  | write_to "$PART"
if [ -s "$WORK/tar" ]; then
  echo "[backup] ERROR: tar ended with status $(cat "$WORK/tar"); data/ not backed up." >&2
  exit 1
fi
finish "$DATA_FILE"

# The Docker secret data_key (compose.yaml); an own compose file may still name the key folder.
KEY=$(data_key_source)
[ -f "$KEY" ] || KEY=$(data_key_file "$(data_key_dir)")
if [ ! -f "$KEY" ] && [ -f "$DATA/.datenschluessel" ]; then
  KEY="$DATA/.datenschluessel"
  echo "[backup] Note: the key still lies in the data folder; moving it to keys/ is described in UPGRADE.md." >&2
fi
VAULT=$(setting BACKUP_KEY_TARGET BACKUP_SCHLUESSEL_ZIEL "")
if [ ! -f "$KEY" ]; then
  echo "[backup] Note: no key file; if the key is in DATA_KEY, keep it separately." >&2
elif [ -n "$VAULT" ]; then
  mkdir -p "$VAULT"
  if [ "$(cd "$VAULT" && pwd)" = "$(cd "$TARGET" && pwd)" ]; then
    echo "[backup] Warning: BACKUP_KEY_TARGET is the backup target; the key then lies next to the dump again." >&2
  fi
  cmp -s "$KEY" "$VAULT/data-key" 2>/dev/null || cp "$KEY" "$VAULT/data-key"
  echo "[backup] data key → $VAULT/data-key"
  # A copy under the old name may be from before a rotation; restoring it would fail.
  if [ -f "$VAULT/datenschluessel" ] && ! cmp -s "$KEY" "$VAULT/datenschluessel"; then
    echo "[backup] Note: $VAULT/datenschluessel is an older key; data-key is the current one." >&2
  fi
else
  echo "[backup] ATTENTION: $KEY is NOT in the backup. Without it, API keys, SMTP password," >&2
  echo "[backup]   vouchers (number, PIN) and the second factor are lost after a restore." >&2
  echo "[backup]   Back it up separately once or set BACKUP_KEY_TARGET." >&2
fi

echo "[backup] removing old backups (> $KEEP_DAYS days)"
find "$TARGET" \( -name 'db_*.sql.gz' -o -name 'db_*.sql.gz.age' \) -mtime "+$KEEP_DAYS" -delete
find "$TARGET" \( -name 'data_*.tar.gz' -o -name 'data_*.tar.gz.age' \) -mtime "+$KEEP_DAYS" -delete

# The admin page (Monitoring) reads this to say how old the newest backup is. Not fatal: the backup stands.
if [ -d "$DATA" ]; then
  date -u +%Y-%m-%dT%H:%M:%SZ > "$DATA/.last-backup.part" && chmod 644 "$DATA/.last-backup.part" \
    && mv "$DATA/.last-backup.part" "$DATA/.last-backup" \
    || echo "[backup] Note: $DATA/.last-backup not written; the admin page then shows no backup." >&2
fi

echo "[backup] done:"
ls -lh "$TARGET" | tail -n 4

# ── Restore ──────────────────────────────────────────────────────────────────
# restore.sh checks completeness and runs with ON_ERROR_STOP (a raw psql call
# reports exit 0 even for half a dump):
#
#   ./scripts/ops/restore.sh backups/db_YYYY-MM-DD_HHMM.sql.gz [backups/data_….tar.gz]
