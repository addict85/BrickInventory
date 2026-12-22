#!/bin/sh
# Prepares the key folder and, where the data key is no Docker secret (an own compose file), creates
# it once there. Runs as its own service before app and jobs (compose.yaml), so they see the folder
# read-only: a bug in the server cannot overwrite the key. A replaced key locks away every stored
# secret, so the script stops rather than create one while an older key may exist
# (UPGRADE.md#schluessel-ordner). A key inside the data folder would ride along in every backup of it.
set -eu

DIR="${KEY_DIR:-/app/keys}"
LEGACY_DIR="${LEGACY_KEY_DIR:-/app/schluessel}"
LEGACY_DATA_KEY="${LEGACY_DATA_KEY:-/app/data/.datenschluessel}"
DATA="${KEY_DATA_DIR:-/app/data}"
OWNER="${KEY_OWNER:-brickinv}"

# An own compose file from before the rename mounts only /app/schluessel and names the
# old file for app and jobs; renaming it there would take the key away from them.
if [ -n "${DATA_KEY_FILE:-}" ]; then
  FILE="$DATA_KEY_FILE"
elif [ ! -d "$DIR" ] && [ -d "$LEGACY_DIR" ]; then
  FILE="$LEGACY_DIR/datenschluessel"
else
  FILE="$DIR/data-key"
fi
FOLDER=$(dirname "$FILE")
case "$FILE" in
  */datenschluessel) PREVIOUS="${DATA_KEY_ALT_FILE:-$FILE.alt}" ;;
  *) PREVIOUS="${DATA_KEY_ALT_FILE:-$FILE.old}" ;;
esac

fail() {
  echo "[keys] FEHLER: $1" >&2
  shift
  for line in "$@"; do echo "[keys]   $line" >&2; done
  exit 1
}

case "$FILE" in
  "$DATA"/*)
    case ",$(printf '%s' "${PROTECTION_OFF_CONFIRMED:-}" | tr -d ' ' | tr '[:lower:]' '[:upper:]')," in
      *,DATA_KEY_FILE,*) echo "[keys] WARNUNG: $FILE liegt in $DATA und damit in jeder Sicherung der Daten (bestätigt)." >&2 ;;
      *) fail "$FILE liegt in $DATA: jede Sicherung der Daten trüge den Schlüssel mit." \
        "Den Schlüssel als Docker-Secret data_key ablegen (UPGRADE.md#datenschluessel-secret)." ;;
    esac
    ;;
esac

# link() never replaces an existing name, so a key already under the new name stays; an
# identical leftover under the old name goes, a different one stops the start.
take_over() {
  [ -e "$1" ] || return 0
  if [ ! -e "$2" ]; then
    # CIFS knows no hard links; mv -n does not overwrite either.
    ln "$1" "$2" 2>/dev/null || mv -n "$1" "$2"
  fi
  if [ -e "$1" ]; then
    cmp -s "$1" "$2" || fail "$1 und $2 sind verschiedene Schlüssel." \
      "Den gültigen als $2 behalten, den anderen entfernen (UPGRADE.md#schluessel-ordner)."
    rm -f "$1"
  fi
  echo "[keys] $1 heisst jetzt $2."
}

if [ "$(basename "$FILE")" = data-key ]; then
  take_over "$FOLDER/datenschluessel" "$FILE"
  take_over "$FOLDER/datenschluessel.alt" "$FOLDER/data-key.old"
fi

if [ -s "$FILE" ]; then
  echo "[keys] Datenschlüssel vorhanden."
elif [ -e "$LEGACY_DATA_KEY" ]; then
  # data/ is read-only here: the key is copied, and app deletes the identical copy in data/
  # at its start. A Docker secret is the host's file, only the operator can fill it.
  case "$FILE" in
    /run/secrets/*) fail "Der Datenschlüssel liegt in $LEGACY_DATA_KEY, das Docker-Secret $FILE fehlt." \
      "Die Datei als Secret ablegen und aus data/ löschen (UPGRADE.md#datenschluessel-ort)." ;;
  esac
  umask 077
  cp "$LEGACY_DATA_KEY" "$FILE.new"
  mv "$FILE.new" "$FILE"
  echo "[keys] Datenschlüssel aus data/ nach $FILE übernommen; app löscht die Kopie in data/ beim Start."
else
  for other in "$LEGACY_DIR/datenschluessel" "$DIR/datenschluessel" "$DIR/data-key"; do
    [ "$other" = "$FILE" ] || [ ! -e "$other" ] \
      || fail "Kein Schlüssel in $FILE, aber $other ist da." "Den Schlüssel nach $FILE verschieben (UPGRADE.md#schluessel-ordner)."
  done
  case "$FILE" in
    /run/secrets/*) fail "Docker-Secret $FILE fehlt (UPGRADE.md#datenschluessel-secret)." ;;
  esac
  # Data without a key is an install whose key lies elsewhere (old folder, restore);
  # during a rotation the previous key is there and a new one is wanted.
  if [ ! -e "$PREVIOUS" ] && [ -n "$(ls -A "$DATA" 2>/dev/null)" ] && [ "${DATA_KEY_CREATE:-}" != 1 ]; then
    fail "Kein Datenschlüssel im Schlüsselordner (DATA_KEY_DIR, Vorgabe ./keys), aber ./data enthält Daten." \
      "Ein neuer Schlüssel machte API-Schlüssel, SMTP-Passwort, Gutscheine und zweiten Faktor unlesbar." \
      "Liegt er noch in ./schluessel: mv schluessel keys  oder  DATA_KEY_DIR=./schluessel in .env." \
      "Nach einer Wiederherstellung: die getrennt gesicherte Datei als keys/data-key ablegen." \
      "Steht er in DATA_KEY oder ist er verloren: DATA_KEY_CREATE=1 in .env (UPGRADE.md#schluessel-ordner)."
  fi
  umask 077
  head -c 32 /dev/urandom | base64 > "$FILE.new"
  mv "$FILE.new" "$FILE"
  echo "[keys] Neuer Datenschlüssel angelegt: $FILE — getrennt von data/ sichern."
  echo "[keys] WARNUNG: Der Schlüssel liegt als Datei im Schlüsselordner; sicherer ist das Docker-Secret data_key," >&2
  echo "[keys]   das compose.yaml vorgibt (UPGRADE.md#datenschluessel-secret)." >&2
fi

# The migration step writes the first admin's start password here, out of every backup of
# data/; app and jobs see it read-only with the rest of the folder.
if [ -d "$DIR" ]; then
  mkdir -p "$DIR/start-password"
  chown "$OWNER" "$DIR/start-password" 2>/dev/null || true
  chmod 700 "$DIR/start-password" 2>/dev/null || true
fi

# The previous key of a rotation is written on the host by root (rotate-data-key.sh); the server reads it.
if [ -e "$PREVIOUS" ]; then
  chown "$OWNER" "$PREVIOUS" 2>/dev/null || true
  chmod 400 "$PREVIOUS" 2>/dev/null || true
fi

# A Docker secret belongs to the host's file; its owner and mode are set there.
case "$FILE" in /run/secrets/*) exit 0 ;; esac
# SMB/CIFS with a fixed uid (the BRICKINV_CHOWN case of data-permissions.sh) refuses
# chown/chmod entirely; ownership then comes from the mount options alone.
chown "$OWNER" "$FOLDER" "$FILE" 2>/dev/null || true
chmod 700 "$FOLDER" 2>/dev/null || true
chmod 400 "$FILE" 2>/dev/null || true
