# ADR 0001: Die Oberfläche bleibt JavaScript mit JSDoc-Typen

*Deutsch · [English](0001-frontend-stays-javascript.md)*

**Stand:** angenommen. **Bereich:** `public/js/`, `public/i18n.js`, `test/`.

## Entscheid

Die Oberfläche und die Tests sind JavaScript (ES-Module bzw. CommonJS), geprüft mit `checkJs`
und denselben strengen Einstellungen wie der Server (`tsconfig.frontend.json`,
`tsconfig.test.json`). Der Server ist TypeScript.

## Gründe

- Der Browser lädt genau den Code, den jsdom und Chrome in den Tests ausführen; esbuild bündelt
  nur. Zwischen Quelle und Geprüftem liegt kein zweiter Übersetzungsschritt.
- JSDoc mit `checkJs` gibt dieselbe Strenge wie TypeScript (unbenutzte Parameter, fehlende
  Rückgaben sind Fehler).
- Die Tests laden die gebauten Module wie der Betrieb (`buildAndRequire`).

## Wann neu entscheiden

Wenn Typen nötig werden, die JSDoc nicht ausdrücken kann. Bisher ist das nicht so.
