# ADR 0005: Papierkorb-Arten `teil` und `figur` werden englisch, in drei Schritten

*Deutsch · [English](0005-trash-kinds-english.md)*

**Stand:** Schritte 1 und 2 umgesetzt, Schritt 3 offen. **Bereich:** `trash.type`,
`src/inventory/trash/trash.ts`, `src/contract/inventory.ts`, App `TrashMappings.kt`.

Der Papierkorb speichert die Art eines Eintrags als `set`, `teil` oder `figur`
(Spalte `trash.type`, CHECK in der Datenbank), und die veröffentlichte App
(android-v2026.11.30) vergleicht diese Werte (`TrashMappings.kt`). Englisch werden
sie in drei Schritten; gespeicherte Zeilen bleiben in jedem Schritt gültig.

1. **Server (umgesetzt, API-Version 2):** Der Vertrag kennt beide Schreibweisen
   (`TrashKind` in `src/contract/inventory.ts`). Der Server antwortet mit `part`
   und `minifig`, wenn der Client `X-App-Api` ab `ENGLISH_TRASH_KINDS_FROM` (3)
   sendet, sonst mit den gespeicherten Werten (`kindForClient()` in
   `src/inventory/trash/trash.ts`, `GET /api/v2/trash` und das Wiederherstellen).
   Die Oberfläche versteht beide (`ICON` in `public/js/components/trash.js`).
   Geprüft: `test/collection/trash-kinds-db.test.js`.
2. **App (umgesetzt, nächste App-Fassung):** Die App liest beide Schreibweisen
   (`TRASH_KINDS` in `TrashMappings.kt`, geprüft in `TrashLabelTest`) und sendet
   `X-App-Api: 3` (`APP_API_VERSION` in `ApiVersion.kt`); ab da bekommt sie Englisch.
   Mit einem Server, der noch API-Version 2 meldet, arbeitet sie weiter: Den Hinweis
   „Server zu alt“ misst sie an `SERVER_API_MIN` (2), nicht an der eigenen Version
   (`ApiVersionTest`).
3. **Offen: wenn `API_MIN_APP` auf 3 steigt** (die Fassung aus Schritt 2 ist
   veröffentlicht und die älteste, die noch arbeiten darf): `kindForClient()`
   antwortet immer englisch, auch dem Browser; `teil` und `figur` fallen aus dem
   Vertrag. Eine Migration schreibt dann `trash.type` um und ersetzt den CHECK;
   bis dahin übersetzt der Server nur auf der Leitung. Weil Einträge nach 30 Tagen
   verfallen, betrifft sie nur die Zeilen des letzten Monats.
