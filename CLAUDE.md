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
Davor war der Code durchgehend Deutsch. Stand 23.11.2026:

- Server-Code (`server.ts`, `src/`, `routes/`, `startup/`, `scripts/`), Tests
  der Web-App und Android-App: deutsche Bezeichner und deutsche
  Prüfmeldungen sind ein festes Verbot. Ausnahmen stehen begründet in
  `NOT_OURS` / `NOT_OURS_IN_TESTS` (`test/ratschen.test.js`) — nur
  gespeicherte Werte, Leitungswerte älterer Clients, Umgebungsvariablen und
  fremde Namen; eine Ausnahme ohne Vorkommen ist rot.
- Dateinamen einiger Tests (z. B. `ratschen.test.js`) sind noch deutsch.

Deutsch bleiben: Commit-Nachrichten und Oberflächentexte (das, was Nutzer auf
Deutsch sehen — `public/locales/de.js`, `values-de/strings.xml`, Mailtexte,
Fehlermeldungen in der Oberfläche). Diese Texte sind kein Code und bleiben für
Schweizer Nutzer verständlich.

## Tests

- Ein Test prüft **Verhalten**: Er führt den Code aus (`buildAndRequire`,
  `testServer`, notfalls der echte Server) und sieht auf das Ergebnis. Eine
  Regex auf den Quelltext bestätigt nur, dass eine Zeile dasteht — nicht, dass
  sie an der richtigen Stelle steht und wirkt.
- Quelltext-Prüfungen bleiben für **Struktur** (Dateien, Abhängigkeiten,
  Verbote). Wie viele Testdateien nur Quelltext lesen, hält
  `test/ratschen.test.js` fest: Die Zahl darf sinken, nie steigen.
- Jeder neue Test nennt im Kopf seine **Gegenprobe**: was kaputt gemacht wurde
  und welcher Teil dann rot war. Ein Test, der nie rot war, ist unbewiesen.
- Android: Gegenproben als Patch (`Android-App/counter-checks/`, von der CI
  gemessen) **nur für sicherheitskritische Tests** — TLS und Pins, Token-Tresor
  und Keystore, Umgang mit dem Token, Rechte; höchstens 149 Patches. Alle anderen
  Gegenproben stehen im Kopf des Tests.
- Leere Listen prüfen nichts: Testdaten so anlegen, dass die geprüften Felder
  in der Antwort vorkommen.

## Prüfen vor dem Push

- `npm test` im Verzeichnis `Web-App/` braucht eine Test-Datenbank
  (`TEST_DATABASE_URL`, `REQUIRE_DB=1`) und läuft parallel, jede Testdatei auf
  einer eigenen Kopie einer Vorlage-Datenbank (`scripts/test-run.js`);
  `npm run test:serial` läuft wie früher nacheinander.
- Browser-Dateien sind Pflicht: `npm test` setzt `REQUIRE_BROWSER=1`, ein
  fehlender Chrome ist rot. Lokal mit `CHROME_BIN=<pfad zu chrome>` laufen
  lassen; überspringen nur ausdrücklich mit `SKIP_BROWSER=1`. Die
  Abschlusszeile von `npm test` nennt, wie viele Browser- und Caddy-Dateien
  übersprungen wurden.
- Während eines Volllaufs **keine Dateien ändern**: Viele Wächter lesen den
  Arbeitsbaum, ein halbfertiger Stand ergibt falsche Fehlschläge.
- Ein roter Lauf ist erst dann ein Ausrutscher, wenn der Test einzeln grün
  läuft **und** die CI auf demselben Stand grün ist.

## Merge auf `main`

Nur auf ausdrückliche Anweisung.
