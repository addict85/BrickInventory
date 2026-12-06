#!/bin/sh
# Creates the data key once and hands it to brickinv. Runs as its own service before app
# and jobs (compose.yaml), so they see the folder read-only: a bug in the server cannot
# overwrite the key.
set -eu

ORDNER="${SCHLUESSEL_ORDNER:-/app/schluessel}"
ALT="${ALTER_SCHLUESSEL:-/app/data/.datenschluessel}"
EIGNER="${SCHLUESSEL_EIGNER:-brickinv}"
DATEI="$ORDNER/datenschluessel"

if [ -s "$DATEI" ]; then
  echo "[schluessel] Datenschlüssel vorhanden."
elif [ -e "$ALT" ]; then
  # Two keys would be a start error; the server explains the move.
  echo "[schluessel] Alter Schlüssel in data/ gefunden — kein neuer angelegt (UPGRADE.md, Datenschlüssel)."
  exit 0
else
  umask 077
  head -c 32 /dev/urandom | base64 > "$DATEI.neu"
  mv "$DATEI.neu" "$DATEI"
  echo "[schluessel] Neuer Datenschlüssel angelegt: ./schluessel/datenschluessel — getrennt von data/ sichern."
fi

# SMB/CIFS with a fixed uid (the BRICKINV_CHOWN case of data-permissions.sh) refuses
# chown/chmod entirely; ownership then comes from the mount options alone.
chown "$EIGNER" "$ORDNER" "$DATEI" 2>/dev/null || true
chmod 700 "$ORDNER" 2>/dev/null || true
chmod 400 "$DATEI" 2>/dev/null || true
