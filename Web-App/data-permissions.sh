#!/bin/sh
# Prepares ./data for brickinv and ends. Runs as root in its own service data-permissions
# (compose.yaml) before app and jobs, without network and with only ./data mounted: a
# symlink the service leaves under /app/data points at most into the read-only image here,
# never at keys or secrets.
set -e

echo "[data-permissions] Datenverzeichnisse werden vorbereitet …"

ZIEL_UID=$(id -u brickinv)
ZIEL_GID=$(id -g brickinv)
WARNUNG=0

# As root only the mount point itself, with -h (a symlink in its place is not followed).
# Everything below belongs to the service.
chown -h brickinv:brickinv /app/data 2>/dev/null || true

# The owner change under /app/data is a repair step (new volume, other UID), not a start
# step: with tens of thousands of images it takes minutes. BRICKINV_CHOWN=auto searches first
# (up to the first hit), always forces it, never skips it (SMB/CIFS with a fixed uid). The
# marker then saves the search over everything; only images/ and instructions/ are still checked.
MARKE=/app/data/.eigentuemer

# Root follows no symlink of the service: find without -L follows none, -xdev stays on the
# volume, chown -h changes only the entry itself.
berichtige() {
  anzahl=$(find /app/data -xdev ! -uid "$ZIEL_UID" -print 2>/dev/null | grep -c '' || true)
  echo "[data-permissions] $anzahl Eintraege mit fremdem Eigentuemer; Eigentuemer wird gesetzt — das kann bei vielen Bildern einige Minuten dauern."
  if find /app/data -xdev ! -uid "$ZIEL_UID" -exec chown -h brickinv:brickinv {} + 2>/dev/null; then
    echo "[data-permissions] Eigentuemer berichtigt."
    return 0
  fi
  # NFS with root_squash and SMB/CIFS refuse root's chown: only the host can repair it, so
  # the start names the command instead of failing; the marker stays unset so the next start warns again.
  rest=$(find /app/data -xdev ! -uid "$ZIEL_UID" -print 2>/dev/null | grep -c '' || true)
  [ "$rest" = 0 ] && return 0
  WARNUNG=1
  echo "[data-permissions] WARNUNG: $rest Eintraege gehoeren weiterhin nicht brickinv (UID $ZIEL_UID, GID $ZIEL_GID)." >&2
  echo "[data-permissions] Liegt ./data auf NFS (root_squash) oder SMB/CIFS, darf root im Container den Eigentuemer nicht aendern." >&2
  echo "[data-permissions] Einmal auf dem Host bzw. dem NAS ausfuehren:  chown -R $ZIEL_UID:$ZIEL_GID <Pfad zu ./data>" >&2
  echo "[data-permissions] Danach neu starten (docker compose up -d). Siehe UPGRADE.md, Eigentuemer der Daten." >&2
  return 1
}

# Not as root: rm removes a symlink itself, and the write happens as brickinv.
# `|| true`: on a read-only volume the marker is optional.
setzeMarke() {
  { rm -f "$MARKE" && su-exec brickinv sh -c 'printf "%s" "$1" > "$2"' marke "$ZIEL_UID" "$MARKE"; } 2>/dev/null || true
}

case "${BRICKINV_CHOWN:-auto}" in
  never)
    echo "[data-permissions] Eigentuemerpruefung uebersprungen (BRICKINV_CHOWN=never)"
    ;;
  always)
    echo "[data-permissions] Vollstaendiger Lauf erzwungen (BRICKINV_CHOWN=always)."
    if berichtige; then setzeMarke; fi
    ;;
  *)
    if [ "$(cat "$MARKE" 2>/dev/null)" = "$ZIEL_UID" ]; then
      # The marker vouches for the state when it was set. Every folder the service writes into
      # keeps growing; a file written later under another UID (an old container during an update,
      # a restore as root) stays unreadable with mode 0600. Read-only search, no writes.
      if [ -n "$(find /app/data/images /app/data/instructions /app/data/vouchers /app/data/uploads -xdev ! -uid "$ZIEL_UID" -print -quit 2>/dev/null)" ]; then
        echo "[data-permissions] Fremde Eigentuemer in Bildern, Anleitungen, Belegen oder Uploads gefunden."
        berichtige || true
      fi
    elif [ -n "$(find /app/data -xdev ! -uid "$ZIEL_UID" -print -quit 2>/dev/null)" ]; then
      echo "[data-permissions] Fremde Eigentuemer gefunden."
      if berichtige; then setzeMarke; fi
    else
      setzeMarke
    fi
    ;;
esac

# What the service creates is readable on the host by its account only (uploads can be
# invoices). Every start brings older uploads in line, as brickinv.
umask 077
su-exec brickinv chmod -R go-rwx /app/data/uploads 2>/dev/null || true

# As brickinv, not as root: a symlink of the service (say images → /etc) would lead a
# root mkdir outside the data folder.
su-exec brickinv mkdir -p \
  /app/data/instructions \
  /app/data/uploads \
  /app/data/images/sets \
  /app/data/images/parts \
  /app/data/images/minifigs \
  || echo "[data-permissions] WARNUNG: Datenverzeichnisse liessen sich als brickinv nicht anlegen (Eigentuemer des Datenordners?)." >&2

if [ "$WARNUNG" = 1 ]; then
  echo "[data-permissions] fertig, mit WARNUNG (siehe oben)."
else
  echo "[data-permissions] fertig."
fi
