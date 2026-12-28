# Oberfläche

*Deutsch · [English](frontend.md)*

Aufbau, Schichten und Lebenslauf einer Ansicht der Web-Oberfläche. Warum sie JavaScript bleibt:
[ADR 0001](adr/0001-frontend-stays-javascript.de.md). Die Schichten des Servers:
[architecture.md](architecture.de.md).


Die Oberfläche ist eine Seite (`index.html`) mit einem Bündel (dazu die Gastseite einer Freigabe,
`share.html`, mit eigenem kleinem Bündel `js/share.bundle.js` aus `js/share-main.js`; die Ansichten
des Besitzers lädt sie als Teil `js/guest-app.js`, [sharing.md](sharing.de.md)). `public/` ist nur Quelle:
`scripts/build-frontend.js` (esbuild) baut die Web-Wurzel `dist/public/` — Kopien aller Dateien aus
`public/`, die Seiten aus `views/` und aus `public/js/main.js` das Bündel `js/app.bundle.js` mit
seinen Chunks. Nur `dist/public/` liefert der Server aus (`WEB_DIR`). Ausserhalb des Bündels laufen
nur `theme-boot.js`, die Kern-Wörterbücher `locales/<sprache>.js`, `pdfjs-boot.js` und
`logviewer.js`.

<a id="anmeldeseite"></a>
**Anmeldeseite und App.** `main.js` ist nur noch der Einstieg der Anmeldung (Anmeldung, Passkey,
Pflicht-Zweitfaktor, Verteiler). Die App selbst (Shell, Navigation, Router, gemeinsame Bausteine) ist
der Teil `app` (`app-entry.js`); `session.js` springt nach der Anmeldung zum Ziel `showApp`, und
`targets.js` lädt den Teil eines Ziels selbst nach. Jede Ansicht ist ein eigener Teil mit Markup und
Code (`gallery-entry.js`, `parts-entry.js` …, oder ihr Modul direkt): ihr Modul setzt seine Vorlage
mit `mountView()` (`generic/templates.js`) an die Stelle des leeren Platzhalters in `index.html`, bevor
es sich daran bindet; Erfassungsdialoge, Vorschau, PDF-Betrachter und Übernahme erst beim ersten
Öffnen (`registerCapture` in `components/components.js`). Wer nach dem Einhängen etwas füllen muss
(Konto- und Lagerortwahl, Filter aus der Adresse, Kontoabschnitt), hört auf `templateMounted`. Nach
der Anmeldung verlässt das Anmeldeformular die Seite (`parkLoginScreen`) und kommt bei Sitzungsende
zurück. Die Gastseite bindet dieselben Vorlagen über `guest-app.js` ein. jsdom bekommt mit
`TEST_BUNDLE` die früher statischen Ansichten gleich mit (`jsdomEntry` in `scripts/build-frontend.js`);
das Nachladen selbst prüfen die Browser-Tests am ausgelieferten Bündel.

<a id="woerterbuecher"></a>
**Wörterbücher.** `public/locales/<sprache>.js` (klassisches Skript, `window.I18N_XX`) lädt die
Seite blockierend, nur in der aktiven Sprache. Ausgeliefert wird davon nur, was die abgemeldeten
Seiten brauchen: `splitLocales()` im Build nimmt die Schlüssel aus Code und Markup der Einstiege
`main.js` und `share-main.js` (auch `präfix.${…}`) und legt den Rest als Chunk mit Inhaltshash ab
(`js/chunks/locale-<sprache>-<hash>.js`); `window.I18N_XX_REST` nennt ihn, und App wie Gastansicht
laden ihn als Bereich `app` (`restOfLanguage` in `i18n.js`). Die Quelle bleibt eine Datei je Sprache. Texte selten geöffneter Teile stehen je Bereich und
Sprache in `public/locales/<bereich>/<sprache>.js` (Modul, `export default { … }`; heute `admin`,
`setup`, `vouchers`): esbuild macht aus jeder Datei einen eigenen Chunk, und `main.js` lädt die
Texte eines Teils vor seinen Modulen (`withTexts`, `loadAreaTexts` in `i18n.js`); ein
Sprachwechsel holt die schon geladenen Bereiche in der neuen Sprache nach. Die Schlüssel von
`<bereich>/de.js` bestimmen den Bereich. `node scripts/generate/split-locales.js` verschiebt sie aus jeder
Kerndatei `<sprache>.js` in `<bereich>/<sprache>.js` (Kommentare über einem Eintrag gehen mit) —
eine neue Sprache oder ein Zweig mit den Texten noch im Kern (etwa `fr.js`, `it.js`) wird so mit
einem Lauf aufgeteilt. `scripts/checks/check-locale-texts.js` hält die Aufteilung: jede Sprache hat jede
Bereichsdatei mit genau den Schlüsseln von `de`, kein Kern hält einen Bereichsschlüssel; alle
übrigen Textregeln gelten über Kern und Bereiche zusammen (`scripts/generate/locales.js` liest beide).

`dist/public/index.html` und `share.html` setzt `buildPage()` aus `views/index.html` und
`views/share.html` zusammen.
`views/index.html` ist der Rahmen (Kopf, Startgerüst, Leiste, Reihenfolge der Teile); jede
Zeile `<!-- include <ansicht>/<teil>.html -->` steht für eine Vorlage, ein Tab oder ein Dialog
je Datei, im Ordner der Ansicht, die ihn zeigt (`views/gallery/set-detail.html`), Geteiltes in
`views/shell/`. Eine Vorlage, die nichts einbindet, bricht den Build ab.

Die Schicht eines Moduls ist sein Verzeichnis unter `public/js/` (`TIERS` in
`scripts/build-frontend.js`); direkt in `public/js/` stehen nur die Einstiege (`main.js`, die Teile
`*-entry.js` wie `app-entry.js` und `admin-entry.js`, `share-main.js`, `guest-app.js`) und die klassischen Skripte.

| Schicht | Verzeichnis | Regel |
|---|---|---|
| Kern | `core/` (`state.js`, `view-state.js`, `events.js` …), dazu `public/i18n.js` | importiert nur Kern (`ui-core-imports-only-core`), kennt also auch keine Ansicht |
| Allgemein | `generic/` (`api.js`, `dom.js`, `format.js`, `dialogs.js` …) | ohne Fachwissen; kennt keine Komponente (`ui-generic-imports-no-component`) und keine Ansicht; `api.js` ist der einzige Weg zum Server; `actions.js` ist nur der Verteiler, Fach-Handler meldet ihr Modul an |
| Komponenten | `components/` (`set-cards.js`, `finance-rows.js`, `trash.js` …) | geteilte Fach-Bausteine ohne eigenen Tab; kennen keine Ansicht (`ui-core-imports-no-view`) |
| Ansichten | `views/<ansicht>/` (`gallery/`, `catalog/`, `admin/` …) | Kern, Allgemein, Komponenten und Module des eigenen Ordners, keine andere Ansicht (`ui-view-to-view`) |

Kein Modul einer Schicht importiert einen Einstieg (`ui-no-entry-import`); die Gastseite
(`share-main.js`) nimmt nur Kern und Allgemein (`ui-share-page-no-app-view`), die Ansichten des
Besitzers erst mit `guest-app.js`, das kein anderes Modul lädt (`ui-app-no-guest-app`).

- **Zustand:** Geteilter Zustand steht in `core/state-store.js` (Variablen mit Settern); gelesen
  wird er über `core/state.js`, das nur die lebenden Bindungen weiterreicht. Schreiben dürfen nur
  Ansichten, Einstiege und die drei Komponenten, denen ein Stück gehört (`app-shell.js`,
  `login-panels.js`, `detail-fields.js`; `ui-state-writers`). Der eigene Zustand eines Moduls
  steht in einem `viewState()` (`view-state.js`); lose Modul-`let` verbietet
  `biome/view-state.grit`. Meldet sich ein anderes Konto an, lädt die Seite neu
  (`previousAccount` in `session.js`): kein Modulzustand überlebt.
- **Handler:** Markup nennt Aktionen nur als `data-click`, `data-change` …;
  `registry.js` ordnet sie zu (die CSP verbietet Inline-Handler), und der Build
  bricht ab, wenn ein Name im Markup nirgends registriert ist.
- **Ansichten untereinander:** Ereignisse (`events.js`), Haken der Navigation
  (`view-hooks.js`), Sprungziele (`targets.js`).
- **Nachladen:** Das Bündel ist ein ES-Modul; Verwaltung (`admin-entry.js`),
  Einrichtung (`setup-entry.js`), Gutscheine (`vouchers-entry.js`) und Barcode-Leser lädt
  `main.js` per `import()` als eigene Chunks (`js/chunks/`, Name mit Inhaltshash).
  `on-demand.js` lädt einen Teil, wenn seine Ansicht öffnet oder ein Ziel/eine Aktion ihn
  braucht; die Einrichtung lädt die Anmeldeseite erst auf den Prüfknopf, nach der Anmeldung
  nur für Verwalter (Assistent). jsdom kennt keine Module und bekommt ein klassisches
  Einzelskript (`TEST_BUNDLE`), in dem `import()` erst beim Aufruf auswertet.
  Auch das Markup solcher Teile (Einstellungs- und Monitor-Tab der Verwaltung,
  Passwortdialog der Benutzerverwaltung, die zwei Einrichtungsdialoge, der Gutschein-Tab)
  steht nicht in `index.html`: die Seite behält einen leeren Platzhalter,
  `views/<teil>/markup.js` importiert die Vorlage als Text und füllt ihn mit
  `mountTemplate()` (`generic/templates.js`), bevor die Module des Teils laufen. Andere
  Module greifen nie auf Felder eines solchen Teils zu, sondern rufen sein Ziel nach
  `viewReady()` (`sourceSettings`, `settingsPath`, `setupStatus` in `targets.js`) oder
  hören auf `templateMounted`; der Router kennt den Abschnitt der Verwaltung nur als
  Pfad, den ihm der Teil meldet (`reportSection`). Nur so
  eingebundenes Markup gilt wie das der Seite als eigenes (`core/static-markup.js`,
  `ui-static-markup-importers`); `templateHtml()` nimmt nur den Typ `ViewTemplate` eines
  `.html`-Imports.
- **Stylesheets:** `styles.css` und `mobile.css` bleiben je eine Quelldatei. `scripts/split-styles.js`
  teilt sie im Build nach Selektoren: was die Anmeldeseite brauchen kann, bleibt in `styles.css` und
  `mobile.css`; was nur ein Teil nennt, kommt nach `css/<teil>.css`, der Rest nach `css/app.css`
  (alle minifiziert). Die Links stehen in `<template class="part-styles">`; `core/part-styles.js`
  setzt den eines Teils beim Laden vor das Template, also vor die Themes, und solange er lädt,
  bleibt die Ansicht verborgen. Die Gastseite bindet alle direkt ein.
- **Rahmen einer Ansicht:** Den Kopf (Pfad, Titel mit Icon, Untertitel) beschreibt die Vorlage mit
  `data-page-head data-title=… data-sub=…`; `generic/page-head.js` zeichnet ihn beim Einhängen, und
  `pageTitle()` gibt den Titel für Kopfzeile, Fenstertitel und Handy-Leiste. Laden, leer und Fehler
  zeigt jede Ansicht über `components/view-frame.js` (`frameLoading`, `frameEmpty`, `frameFailed`).
- **Listen:** Seiten nach dem Cursor des Servers (`cursor`, `next_cursor`; der Gast nach Nummer), geholt vom
  einen Pager in `components/list-pager.js`: Nach einer gescheiterten Seite bleibt das Geladene, mit Wiederholung;
  gezeichnet über `components/windowed-rows.js` mit höchstens 300 Einträgen; `list-position.js`
  zeigt «120–180 von 20'000».
- **Grössenbudget:** `scripts/checks/check-bundle-size.js` (in `npm run lint`) baut in ein
  temporäres Verzeichnis und vergleicht die gzip-Grössen von Seite, Start-JavaScript, allem
  JavaScript der Anmeldeseite (höchstens 50 KB), grösstem Chunk, Wörterbuch-Rest, Gastseite,
  Stylesheets der Anmeldeseite (höchstens 25 KB) und grösstem Wörterbuch mit
  `scripts/checks/bundle-budget.json`.
- **Markup:** Tag `html` (maskiert jeden Wert), nur über `setHtml()`/`insertHtml()`
  in die Seite (`biome/ui-markup.grit`). Sichtbarkeit über das `hidden`-Attribut,
  Aussehen über Klassen (`biome/ui-inline-style.grit`); nur Laufzeitwerte (Breite,
  Farbe aus dem Katalog) kommen über `data-width` & Co. (`styles.js`).
- **Texte:** `t()` maskiert eingesetzte Werte, `tText()` nicht (für `textContent`).
- **Prüfung:** jsdom-Tests über das echte Bündel (`test/helpers/ui.js`) oder echte
  Module (`moduleWindow()` in `test/helpers/bundle.js`), Chrome-Tests über
  `test/helpers/app-browser.js`.

## Lebenslauf einer Ansicht

Eine Ansicht durchläuft vier Schritte; keiner braucht den Import einer anderen Ansicht.

1. **Einbinden:** Das Markup steht in `index.html` (oder kommt per `mountTemplate()` mit dem
   Chunk). Beim Laden meldet das Modul seine Handler (`registerActions`), seine Haken
   (`registerView(name, { open, reload, reset, leave })`) und seine Abos (`subscribe`) an.
2. **Zustand:** `open` lädt Daten in den eigenen `viewState()`; was andere Ansichten sehen
   sollen, geht über einen Setter aus `state-store.js`.
3. **Ereignisse:** `data-click` & Co. laufen über `generic/actions.js` zum Handler; was andere
   betrifft, meldet die Ansicht mit `emit()`, statt sie zu rufen.
4. **Abbau:** `leave` hält Abfragen und Zeitgeber an; was danach noch eintrifft, prüft, ob es
   noch gilt. Einen Kontowechsel räumt das Neuladen der Seite ab.

Beispiel, der Monitor der Verwaltung (`views/admin/admin.js`, gekürzt):

```js
const adminState = viewState(() => ({ jobPollTimer: null }));     // 2. eigener Zustand

function nextJobPoll(ms) {
  const timer = setTimeout(() => ifVisible(() => adminState.jobPollTimer === timer && pollJobStatus()), ms);
  adminState.jobPollTimer = timer;                                 // 4. nur der letzte Zeitgeber gilt
}
function stopJobPolling() {
  if (adminState.jobPollTimer) clearTimeout(adminState.jobPollTimer);
  adminState.jobPollTimer = null;
}

registerActions({ triggerCsvSync, queueCatalogImages /* … */ });  // 1. + 3. Handler
registerView('monitor', {
  open: () => { stopJobPolling(); pollJobStatus(); },              // 2. laden
  leave: stopJobPolling,                                           // 4. abbauen
});
```

Die Navigation (`views/shell/navigation.js`) ruft beim Öffnen eines Tabs `runView(tab, 'open')`
und beim Wechsel weg vom Monitor `runView('monitor', 'leave')` (`core/view-hooks.js`); ist der
Teil noch nicht geladen, lädt `on-demand.js` ihn und holt die Haken nach. Eine Ansicht mit
Zeitgebern oder offenen Strömen braucht `leave` und einen Aufruf dort.
