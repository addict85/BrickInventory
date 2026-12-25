# ADR 0013: Bedingte Listen und gebündelte Outbox für die Offline-App

*Deutsch · [English](0013-conditional-sync-and-outbox.md)*

**Stand:** angenommen. **Bereich:** `src/http/conditionalList.ts`, `routes/api/outbox.ts`,
`src/idempotency`, Android `core-data-sync`, `core-offline`.

## Entscheid

Die App hält ihre Listen offline. Listen mit `conditional` im Vertrag tragen ein starkes ETag ihres
Rumpfs; ein `If-None-Match` mit diesem Tag bekommt `304` ohne Rumpf. Änderungen, die offline entstehen,
sammelt die App in einer Outbox und schickt sie gebündelt an `POST /api/v2/outbox/batch`. Jeder Eintrag
läuft wie seine Einzelanfrage: gleiche Vertragsprüfung, gleicher Handler, `If-Match` mit der Version
des Eintrags und ein `Idempotency-Key`.

## Gründe

- Eine unveränderte Liste kostet weder Übertragung noch Dekodieren und Schreiben auf dem Gerät.
- Das Tag hängt nur vom Inhalt ab und ist damit über mehrere Web-Prozesse gleich
  ([ADR 0010](0010-web-processes.de.md)); ein Zeitstempel oder Zähler müsste abgeglichen werden.
- Ein Bündel spart Verbindungsaufbau und Batterie nach langer Offline-Zeit; der Idempotenzschlüssel
  macht eine Wiederholung nach Abbruch harmlos, `If-Match` verhindert, dass eine alte Offline-Änderung
  eine neuere überschreibt (`409` mit dem aktuellen Stand).

## Folgen

Nur die in `OUTBOX_ROUTES` genannten Routen sind bündelbar. Eine neue Offline-Änderung braucht dort
einen Eintrag und eine `precondition` im Vertrag.
