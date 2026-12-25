# ADR 0002: `src/inventory` besitzt die Bestandstabellen

*Deutsch · [English](0002-inventory-owns-stock-tables.md)*

**Stand:** angenommen. **Bereich:** `src/inventory`, `src/sets`, `src/parts`, `src/minifigs`.

## Entscheid

Die Tabellen `sets`, `parts`, `minifigs`, die Käufe (`*_acquisitions`), die Lagerorte und der
Papierkorb gehören `src/inventory`, nicht `src/sets`. `src/sets` besitzt nur, was allein das Set
betrifft: eigene Anleitungen, Nummern-Aliase und gemerkte Barcodes.

## Gründe

Diese Tabellen sind ein Modell: Die Menge leitet sich aus den Käufen ab, Teile und Figuren eines
Sets hängen mit Fremdschlüssel und Kaskade an seiner Zeile, und Lagerort, Papierkorb,
Versionsprüfung und Haushaltsblick gelten für alle drei gleich. `inventory` steht deshalb unter
`sets`, `parts` und `minifigs` (`LEVELS` in `scripts/checks/layers.js`) und über `finances`, das
den Bestand über sein Lesemodell bekommt.

## Folgen

Wer die Tabelle `sets` in `src/sets` sucht, findet sie in `scripts/checks/table-owners.js`.
Beim Umnummerieren eines Sets (`src/sets/renumber.ts`) verschiebt jeder Besitzer seine Zeilen
selbst; die Wunschliste meldet sich dafür mit `atAccountRenumbered` an (`startup/wiring.ts`).
