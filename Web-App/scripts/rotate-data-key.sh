#!/bin/sh
# Rotates the data key, for instance when ./schluessel/datenschluessel may have leaked
# (UPGRADE.md#datenschluessel-wechseln). In the folder with compose.yaml:
#
#   sudo sh scripts/rotate-data-key.sh           start
#   sudo sh scripts/rotate-data-key.sh finish    delete the previous key
#
# Start: the current key becomes datenschluessel.alt, the `schluessel` service creates a
# new one, and app and jobs rewrite at start whatever only the old one opens
# (DATA_KEY_ALT_FILE in compose.yaml). The old subcommands beginnen/abschliessen stay
# accepted, the docs and the owner's notes name them.
set -eu

FOLDER="${SCHLUESSEL_ORDNER:-./schluessel}"
CURRENT="$FOLDER/datenschluessel"
PREVIOUS="$FOLDER/datenschluessel.alt"

case "${1:-start}" in
  start | beginnen)
    [ -s "$CURRENT" ] || { echo "[key] ERROR: $CURRENT is missing; call this in the folder with compose.yaml." >&2; exit 1; }
    if [ -e "$PREVIOUS" ]; then
      echo "[key] ERROR: $PREVIOUS already exists; a rotation is open. Finish it first." >&2
      exit 1
    fi
    docker compose stop app jobs
    mv "$CURRENT" "$PREVIOUS"
    docker compose up -d
    echo "[key] New key created. Next:"
    echo "  1. docker compose logs app | grep Schlüsselwechsel   (how many values were rewritten)"
    echo "  2. back up the new $CURRENT separately (BACKUP_SCHLUESSEL_ZIEL) and replace the old copy there"
    echo "  3. accounts with a second factor create new recovery codes"
    echo "  4. sudo sh scripts/rotate-data-key.sh finish"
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
    echo "Usage: sh scripts/rotate-data-key.sh [start|finish]" >&2
    exit 2
    ;;
esac
