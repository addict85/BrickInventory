# ADR 0006: Leitungsfelder ausserhalb der Namensregel

*Deutsch · [English](0006-wire-names-outside-the-rule.md)*

**Stand:** angenommen, schrumpft mit API-Version 3. **Bereich:** `src/contract`,
`scripts/generate/contract-naming.js`, `scripts/generate/contract-opaque.js`.

## Regel

Unter `/api/v2` ist alles englisch, Felder `snake_case`, jedes Feld mit Schema. `npm run contract`
bricht bei einem neuen `camelCase`-Feld oder einem Feld ohne Schema (`z.unknown()`,
`record(…, unknown)`) ab.

## Ausnahmen und wo sie stehen

Die Listen stehen als Daten im Werkzeug, je Eintrag mit Grund, nicht in der Dokumentation:

- **camelCase:** die Ausnahmeliste in `scripts/generate/contract-naming.js`. Sie enthält nur Felder,
  die die veröffentlichte App (ihre erzeugten Kotlin-Typen) als Pflichtfeld dekodiert, liest oder
  sendet, dazu gespeicherte Werte (`isWarning` der Importergebnisse) und die BrickLink-Zustände
  `N`/`U`. Ein Eintrag, der im Vertrag nicht mehr vorkommt, ist ein Fehler.
- **Ohne Schema:** `scripts/generate/contract-opaque.js` — nur WebAuthn-Optionen und -Antworten,
  `Diagnose` und die Platzhalterwerte `vars`.
- **Doppelte Felder** (`currency`/`currency_code`, `total_value` neben `value_total`, `parts-list`
  neben `partslist-pdf`): `outdated()` markiert sie als `deprecated`. Die Kotlin-Typen tragen dann
  `@Deprecated(level = ERROR)`, `contract.d.ts` `@deprecated`, und `scripts/checks/check-deprecated.js`
  lässt die Oberfläche sie nicht lesen. Der Server sendet sie bis API-Version 3
  (`compat.json`, `contract-outdated-fields`).

## Gründe

Server und App werden zusammen aktualisiert, aber eine veröffentlichte App läuft weiter, bis
`API_MIN_APP` sie ausschliesst. Ein umbenanntes Pflichtfeld bräche sie sofort.
