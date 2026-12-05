#!/bin/sh
# Richtet ./data für brickinv ein und endet. Läuft als root im eigenen Dienst
# daten-rechte (compose.yaml) vor app und jobs, ohne Netz und nur mit ./data
# eingehängt: Ein Symlink, den der Dienst unter /app/data ablegt, zeigt hier
# höchstens auf das schreibgeschützte Image, nie auf Schlüssel oder Secrets.
set -e

echo "[daten-rechte] Datenverzeichnisse werden vorbereitet …"

ZIEL_UID=$(id -u brickinv)
ZIEL_GID=$(id -g brickinv)
WARNUNG=0

# Als root nur der Einhängepunkt selbst, mit -h (ein Symlink an seiner Stelle
# wird nicht verfolgt). Alles darunter gehört dem Dienst.
chown -h brickinv:brickinv /app/data 2>/dev/null || true

# The owner change under /app/data is a repair step (new volume, other UID), not a start
# step: with tens of thousands of images it takes minutes. BRICKINV_CHOWN=auto searches first
# (up to the first hit), always forces it, never skips it (SMB/CIFS with a fixed uid). The
# marker then saves the search over everything; only images/ and instructions/ are still checked.
MARKE=/app/data/.eigentuemer

# Root folgt dabei keinem Symlink des Dienstes: find ohne -L verfolgt keine,
# -xdev bleibt im Datenträger, chown -h ändert nur den Eintrag selbst.
berichtige() {
  anzahl=$(find /app/data -xdev ! -uid "$ZIEL_UID" -print 2>/dev/null | grep -c '' || true)
  echo "[daten-rechte] $anzahl Eintraege mit fremdem Eigentuemer; Eigentuemer wird gesetzt — das kann bei vielen Bildern einige Minuten dauern."
  if find /app/data -xdev ! -uid "$ZIEL_UID" -exec chown -h brickinv:brickinv {} + 2>/dev/null; then
    echo "[daten-rechte] Eigentuemer berichtigt."
    return 0
  fi
  # NFS with root_squash and SMB/CIFS refuse root's chown: only the host can repair it, so
  # the start names the command instead of failing; the marker stays unset so the next start warns again.
  rest=$(find /app/data -xdev ! -uid "$ZIEL_UID" -print 2>/dev/null | grep -c '' || true)
  [ "$rest" = 0 ] && return 0
  WARNUNG=1
  echo "[daten-rechte] WARNUNG: $rest Eintraege gehoeren weiterhin nicht brickinv (UID $ZIEL_UID, GID $ZIEL_GID)." >&2
  echo "[daten-rechte] Liegt ./data auf NFS (root_squash) oder SMB/CIFS, darf root im Container den Eigentuemer nicht aendern." >&2
  echo "[daten-rechte] Einmal auf dem Host bzw. dem NAS ausfuehren:  chown -R $ZIEL_UID:$ZIEL_GID <Pfad zu ./data>" >&2
  echo "[daten-rechte] Danach neu starten (docker compose up -d). Siehe UPGRADE.md, Eigentuemer der Daten." >&2
  return 1
}

# Nicht als root: rm entfernt einen Symlink selbst, und geschrieben wird als
# brickinv. `|| true`: Auf einem nur lesbaren Datenträger ist die Marke kein Muss.
setzeMarke() {
  { rm -f "$MARKE" && su-exec brickinv sh -c 'printf "%s" "$1" > "$2"' marke "$ZIEL_UID" "$MARKE"; } 2>/dev/null || true
}

case "${BRICKINV_CHOWN:-auto}" in
  never)
    echo "[daten-rechte] Eigentuemerpruefung uebersprungen (BRICKINV_CHOWN=never)"
    ;;
  always)
    echo "[daten-rechte] Vollstaendiger Lauf erzwungen (BRICKINV_CHOWN=always)."
    if berichtige; then setzeMarke; fi
    ;;
  *)
    if [ "$(cat "$MARKE" 2>/dev/null)" = "$ZIEL_UID" ]; then
      # The marker vouches for the state when it was set. Images and instructions keep being
      # written; one written later under another UID (an old container still running during an
      # update, a restore as root) stays unreadable with mode 0600. Read-only search, no writes.
      if [ -n "$(find /app/data/images /app/data/instructions -xdev ! -uid "$ZIEL_UID" -print -quit 2>/dev/null)" ]; then
        echo "[daten-rechte] Fremde Eigentuemer in Bildern oder Anleitungen gefunden."
        berichtige || true
      fi
    elif [ -n "$(find /app/data -xdev ! -uid "$ZIEL_UID" -print -quit 2>/dev/null)" ]; then
      echo "[daten-rechte] Fremde Eigentuemer gefunden."
      if berichtige; then setzeMarke; fi
    else
      setzeMarke
    fi
    ;;
esac

# Was der Dienst anlegt, liest auf dem Host nur sein Konto (Uploads können
# Rechnungen sein). Ältere Uploads zieht jeder Start nach, als brickinv.
umask 077
su-exec brickinv chmod -R go-rwx /app/data/uploads 2>/dev/null || true

# Als brickinv, nicht als root: Ein Symlink des Dienstes (etwa images → /etc)
# führte ein mkdir von root ausserhalb des Datenordners.
su-exec brickinv mkdir -p \
  /app/data/instructions \
  /app/data/uploads \
  /app/data/images/sets \
  /app/data/images/parts \
  /app/data/images/minifigs \
  || echo "[daten-rechte] WARNUNG: Datenverzeichnisse liessen sich als brickinv nicht anlegen (Eigentuemer des Datenordners?)." >&2

if [ "$WARNUNG" = 1 ]; then
  echo "[daten-rechte] fertig, mit WARNUNG (siehe oben)."
else
  echo "[daten-rechte] fertig."
fi
