# ADR 0009: Oberfläche ohne Framework

*Deutsch · [English](0009-frontend-without-framework.md)*

**Stand:** angenommen. **Bereich:** `public/js`, `scripts/build-frontend.js`. Ergänzt
[ADR 0001](0001-frontend-stays-javascript.de.md) (JavaScript mit JSDoc-Typen).

## Entscheid

Die Weboberfläche ist JavaScript ohne Framework (kein React, Vue, Svelte): Ansichten sind Module mit
einem Zustandsobjekt (`viewState()`), Markup entsteht über die getaggte Vorlage `html` und
`setHtml()`, Daten über `api()`. esbuild bündelt, `check-bundle-size.js` hält Budgets.

## Gründe

- Die Seiten sind Listen, Formulare und Diagramme; ein virtuelles DOM bringt dafür keinen Vorteil, kostet
  aber Laufzeit und Bündelgrösse (Startbudget unter 112 KB gzip).
- Weniger Abhängigkeiten heisst weniger Lieferkette und weniger erzwungene Umbauten bei Major-Versionen.
- Escaping und sichere Adressen sind an einer Stelle erzwungen (`biome/ui-markup.grit`,
  `ui-raw-html.grit`, `ui-url-attributes.grit`); ein Framework hätte eigene Ausnahmen.

## Folgen

Muster, die ein Framework mitbrächte (Zustand, Routen, Ereignisse), sind eigene kleine Module unter
`public/js/core`; die Grit-Regeln und dependency-cruiser halten ihre Grenzen.
