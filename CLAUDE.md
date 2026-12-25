# Arbeitsregeln für dieses Repository

## Kommentare

Ein Kommentar sagt, **warum** der Code so ist — in zwei bis fünf Zeilen.
Die **Geschichte** (wer was gemeldet hat, was vorher dastand, wie gemessen
wurde, welche Gegenproben liefen) gehört in die **Commit-Nachricht**, nicht in
den Code. `git log -p` und `git blame` finden sie dort wieder.

Gemessen am 25.10.2026: 50,5 % der Zeilen in `server.ts`, `routes/` und
`utils/` waren Kommentare. Der Inhalt war gut, die Form nicht: Ein Diff aus
40 Zeilen Logik und 200 Zeilen Erzählung ist nicht prüfbar.

- Neue Kommentare halten sich daran.
- Lange Begründungen stehen nicht im Baum; die Geschichte einer Stelle
  gehört in die Commit-Nachricht. Das frühere Archiv `Web-App/docs/begruendungen/`
  ist über `git log -- Web-App/docs/begruendungen` erreichbar (zuletzt
  enthalten in `fd6cf5e`). Viele Kurzfassungen im Code sind noch maschinell
  gewählt — wer die Stelle anfasst, schreibt sie zu einem echten *Warum* um.
- Ein Test prüft Code, nicht Kommentartext. Wo eine Begründung im Code stehen
  muss (z. B. eine bewusste Ausnahme), gehört sie in die Kurzfassung.
- Testdateien dürfen im Kopf die Gegenproben aufzählen; das ist dort Teil
  der Prüfung, nicht Geschichte.

## Sprache

Seit Runde 30 (17.11.2026, Entscheid des Nutzers) ist der Quellcode auf
Englisch: Bezeichner (Variablen, Klassen, Funktionen, Methoden), Kommentare,
Testnamen, Datei- und Verzeichnisnamen sowie das Datenbankschema und der
API-Vertrag (OpenAPI, Zod-Schemas, erzeugte Kotlin-Typen, `shared/app-interface.json`).
Davor war der Code durchgehend Deutsch. Das ist eine Review-Regel, kein Detektor:
Ausnahmen sind nur gespeicherte Werte, Leitungswerte älterer Clients und
fremde Namen.

Seit dem 10.12.2026 (Entscheid des Nutzers) sind auch die Umgebungsvariablen und
`.env.example` englisch. Ein deutscher Name von früher gilt als Ausweichname weiter
(`setting` in `scripts/ops/env-setting.sh`, `RENAMED_VARIABLES` im Server, `${NEU:-${ALT}}`
in `compose.yaml`). Jede Einstellung geht über `.env`; `compose.yaml` muss der
Betreiber nie anpassen.

Seit dem 23.12.2026 (Entscheid des Nutzers) sind auch die Commit-Nachrichten
englisch; ältere deutsche Nachrichten bleiben, wie sie sind.

Deutsch bleiben: Oberflächentexte (das, was Nutzer auf
Deutsch sehen — `public/locales/de.js`, `values-de/strings.xml`, Mailtexte,
Fehlermeldungen in der Oberfläche). Diese Texte sind kein Code und bleiben für
Schweizer Nutzer verständlich. Ausnahme: die deutschen Farb- und Kategoriewörter
(`shared/{color,category}-words.json`) übersetzen fremde Namen Wort für Wort und
werden für beide Apps als Code erzeugt (`ColorWords.kt`, `CategoryWords.kt`), nicht
als `strings.xml`.

## Tests

- Ein Test prüft **Verhalten**: Er führt den Code aus (`buildAndRequire`,
  `testServer`, Browser, Robolectric) und sieht auf das Ergebnis. Tests, die
  Quelltext lesen, gibt es nicht; Ausnahme ist `NetworkSecurityTest`
  (Sicherheitskonfiguration, die kein Werkzeug prüft).
- Jeder neue Test nennt im Kopf seine **Gegenprobe**: was kaputt gemacht wurde
  und welcher Teil dann rot war. Ein Test, der nie rot war, ist unbewiesen.
- Struktur prüfen Werkzeuge, nicht Tests: Biome mit `biome/*.grit`,
  dependency-cruiser (`npm run deps`), TypeScript strict; auf Android detekt,
  Lint (Warnungen sind Fehler) und `moduleEdgesCheck`; Workflows zizmor und
  `.github/scripts/release-guard.js`. Eine neue Regel gehört dorthin.
- Abdeckung: Grenzen in `Web-App/scripts/coverage-limits.json`, Kover im
  Android-Build, pitest auf `core-security`, `core-network`, `core-offline`,
  `core-data-sync`, `core-auth`, `core-data` (Pakete `data.repository`,
  `data.session`), `core-data-remote` (nur `safeCall`), `core-data-collection`,
  `core-data-share`, `core-state` und `core-ui-state` (Mindestscore je 80 %,
  festgelegt im `mutation`-Block des Moduls). Kein Test für
  einen Fall, den ein grösserer Verhaltenstest schon abdeckt.
- Leere Listen prüfen nichts: Testdaten so anlegen, dass die geprüften Felder
  in der Antwort vorkommen.

## Prüfen vor dem Push

- Web-App: `npm run lint`, `npm run format:check`, `npm run deps`,
  `npm run typecheck`, `typecheck:frontend`, `typecheck:tests` und `npm test`
  (Test-Datenbank über `TEST_DATABASE_URL`, `REQUIRE_DB=1`; Chrome über
  `CHROME_BIN`, überspringen nur mit `SKIP_BROWSER=1`). Einzeln:
  `node scripts/test-run.js test/<bereich>/<datei>` (kurz `test/<datei>`, ein Ordner
  `test/<bereich>` nimmt alle Dateien darin).
- Android: `./gradlew testDebugUnitTest detekt :app:lintRelease
  moduleEdgesCheck koverVerifyApp`.
- Ein roter Lauf ist erst dann ein Ausrutscher, wenn der Test einzeln grün
  läuft **und** die CI auf demselben Stand grün ist.

## Merge auf `main`

Nur auf ausdrückliche Anweisung.
