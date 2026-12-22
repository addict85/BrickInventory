#!/bin/sh
# Rotates the data key, for instance when ./keys/data-key may have leaked
# (UPGRADE.md#datenschluessel-wechseln). In the folder with compose.yaml:
#
#   sudo sh scripts/ops/rotate-data-key.sh           start
#   sudo sh scripts/ops/rotate-data-key.sh finish    delete the previous key
#
# Start: the current key is copied to data-key.old in the key folder, a new one is written where
# compose.yaml takes the Docker secret data_key from, and app and jobs rewrite at start whatever
# only the old one opens (DATA_KEY_ALT_FILE in compose.yaml). The old subcommands
# beginnen/abschliessen stay accepted, the docs and the owner's notes name them.
set -eu

# An own compose file from before the English rename still names the old files; the key
# service then creates the new key under the old name too.
. "$(dirname "$0")/data-key-location.sh"
FOLDER=$(data_key_dir)
CURRENT=$(data_key_source)
# An own compose file without the secret still names the file in the key folder.
[ -s "$CURRENT" ] || CURRENT=$(data_key_file "$FOLDER")
case "$(data_key_file "$FOLDER")" in
  */datenschluessel) PREVIOUS="$FOLDER/datenschluessel.alt" ;;
  *) PREVIOUS="$FOLDER/data-key.old" ;;
esac

case "${1:-start}" in
  start | beginnen)
    [ -s "$CURRENT" ] || { echo "[key] ERROR: $CURRENT is missing; call this in the folder with compose.yaml." >&2; exit 1; }
    if [ -e "$PREVIOUS" ]; then
      echo "[key] ERROR: $PREVIOUS already exists; a rotation is open. Finish it first." >&2
      exit 1
    fi
    docker compose stop app jobs
    (umask 077 && cp "$CURRENT" "$PREVIOUS")
    # In place: owner and mode of the secret's file stay, and a stopped container mounts it anew.
    head -c 32 /dev/urandom | base64 > "$CURRENT.new"
    cat "$CURRENT.new" > "$CURRENT"
    rm -f "$CURRENT.new"
    docker compose up -d
    echo "[key] New key created. Next:"
    echo "  1. docker compose logs app | grep Schlüsselwechsel   (how many values were rewritten)"
    echo "  2. back up the new $CURRENT separately (BACKUP_KEY_TARGET) and replace the old copy there"
    echo "  3. accounts with a second factor create new recovery codes"
    echo "  4. sudo sh scripts/ops/rotate-data-key.sh finish"
    ;;
  finish | abschliessen)
    [ -e "$PREVIOUS" ] || { echo "[key] No rotation open."; exit 0; }
    # The server's log line (startup/database.ts) is still worded in German.
    if ! docker compose logs app 2>/dev/null | grep -q 'Schlüsselwechsel:'; then
      echo "[key] ERROR: the server has not reported the rotation yet (docker compose logs app)." >&2
      exit 1
    fi
    rm -f "$PREVIOUS"
    docker compose restart app jobs
    echo "[key] Rotation finished; the previous key is deleted."
    ;;
  *)
    echo "Usage: sh scripts/ops/rotate-data-key.sh [start|finish]" >&2
    exit 2
    ;;
esac
