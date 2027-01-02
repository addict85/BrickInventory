# Strukturprüfungen der Web-App

*Deutsch · [English](checks.md)*

Was ein Werkzeug statt eines Tests prüft, je mit Zweck und einem Beispiel, das rot wird.
Die eigenen Regeln stehen als Daten in `scripts/checks/rules.json`; `scripts/checks/check-rules.js`
verlangt, dass jede dort genannte Datei auch hier vorkommt. `npm run lint` und `npm run deps` rufen
die Skripte ihrer Gruppe über `scripts/checks/run.js` nebeneinander auf.

Die Sprache des Codes (Englisch, `docs/CONTRIBUTING-RULES.md`) ist eine Review-Regel: Die früheren Detektoren für
deutsche Namen, Genitive und die Zeile `z` sind entfallen, ebenso die Prüfung von Namen in
Kommentaren und die von doppelten Importen. Gespeicherte deutsche Werte tragen den Kommentar
`German on purpose: <Grund>`. Nur der Vertrag (`scripts/generate/contract-naming.js`) prüft
deutsche Aufzählungswerte weiter, weil sie Leitungswerte veröffentlichter Clients sind.

| Prüfung | Werkzeug | Zweck | Beispiel für einen Verstoss |
|---|---|---|---|
| **Biome-Plugins** (`biome.json`, `biome/*.grit`) | `npm run lint` | | |
| `biome/clock.grit` | Biome | Zeit nur über `k.clock` / `d.clock` (auch in `routes/`, `startup/`, `jobs/`) | `Date.now()` in einem Dienst |
| `biome/config-at-start.grit` | Biome | `config()` nur beim Start lesen | `config()` in einem Dienst |
| `biome/numeric-row-fields.grit` | Biome | Geld und Mengen in Zeilentypen sind Zahlen | `avg_purchase_price: string \| null` |
| `biome/one-channel.grit` | Biome | ein Kontokanal, Ereignisse über `src/infra/event.ts` | ein zweites `AsyncLocalStorage` |
| `biome/one-transaction-form.grit` | Biome | eine Form der Arbeitseinheit: `k.transact(t => …)` | `db.transaction()` in einem Dienst |
| `biome/outbound-http.grit` | Biome | ausgehendes HTTP nur über `src/infra/fetch.ts` | globales `fetch()` in `src/` |
| `biome/password-check.grit` | Biome | Passwörter an einer Stelle vergleichen | `argon2.verify()` ausserhalb `passwordHash.ts` |
| `biome/relative-import-type.grit` | Biome | keine relativen `import('./x').T` in Typen | `import('./context').X` |
| `biome/server-bans.grit` | Biome | kein prozessweiter Zustand über `global` oder `Proxy` | `globalThis.cache = …` |
| `biome/silent-catch.grit` | Biome | kein stilles `catch` | `catch {}` ohne Meldung |
| `biome/sql-in-repositories.grit` | Biome | SQL nur in Repositories und `readPort.ts` | `SELECT … FROM` in einem Dienst |
| `biome/sync-fs.grit` | Biome | keine synchronen Dateiaufrufe (`*Sync(`) in `src/`; ausgenommen nur Code, der einmal je Prozess läuft (Liste in `biome.json`) | `fs.existsSync()` im Anfragepfad |
| `biome/thin-routes.grit` | Biome | Routen bleiben dünn: kein `try`, keine eigene Fehlerantwort | `res.status(400).json(…)` in `routes/` |
| `biome/transaction-body.grit` | Biome | in `k.transact` nur Abfragen über `t` | `k.db.get()` im Transaktionsrumpf |
| `biome/ui-url-attributes.grit` | Biome | `href`, `src`, `srcset`, `action`, `formaction` in `html`-Templates nur über `safeUrl()` | `href="${link}"` |
| `biome/ui-api-wrapper.grit` | Biome | die Oberfläche ruft die API nur über `api()`/`apiRaw()` | `fetch('/api/…')` in `public/js` |
| `biome/ui-inline-style.grit` | Biome | keine Inline-Stile | `el.style.display = 'none'` |
| `biome/ui-markup.grit` | Biome | Markup nur über `setHtml()`/`insertHtml()` | `el.innerHTML = s` |
| `biome/ui-raw-html.grit` | Biome | `rawHtml()` nur mit Literal | `rawHtml(text)` |
| `biome/ui-storage.grit` | Biome | Browserspeicher nur über `core/storage.js` | `localStorage.getItem()` in einer Ansicht |
| `biome/view-state.grit` | Biome | Modulzustand in einem `viewState()`-Objekt | ein `let` auf Modulebene in einer Ansicht |
| **dependency-cruiser** (`.dependency-cruiser.cjs`, Rangfolge `scripts/checks/layers.js`) | `npm run deps` | | |
| Schichten (`level:*`, `finance-layer:*`) | dependency-cruiser | ein Bereich importiert nur tiefere Ebenen | `src/settings` importiert `src/finances` |
| Bereichsgrenzen (`area-only-via-index`, `foreign-repository`, `outer-layers-not-to-repositories`, `leaves-stay-leaves`, `read-port-is-sql-only` …) | dependency-cruiser | andere Bereiche nur über `index.ts`, ihre HTTP-Seite nur über `http/index.ts` | `routes/` importiert `src/sets/repository/…` |
| Routen und Rand (`route-*`, `routes-*`, `express-only-at-http-edge`, `http-side-only-from-outside`, `startup-not-to-routes`) | dependency-cruiser | Express und Routen nur am HTTP-Rand | ein Dienst importiert `express` |
| Infrastruktur und Aufträge (`infra-knows-no-domain`, `db-is-infrastructure`, `jobs-not-to-db`, `queue-knows-no-domain`, `clients-only-via-sources` …) | dependency-cruiser | Infrastruktur kennt keine Fachbereiche | `src/infra` importiert `src/sets` |
| Hygiene (`no-circular`, `no-orphans`, `not-to-unresolvable`, `no-late-require`) | dependency-cruiser | keine Zyklen, keine toten Module | zwei Module importieren sich gegenseitig |
| Oberfläche (`ui-*`) | dependency-cruiser | Ebenen `core` → `generic` → `components` → `views` | eine Ansicht importiert eine andere |
| **Prüfskripte** (`scripts/checks/check-*.js`) | | | |
| `scripts/checks/check-api-contract.js` | `npm run check-contract` (von Hand) | Antworten eines laufenden Servers passen zum Vertrag | eine GET-Route liefert ein Feld ohne Schema |
| `scripts/checks/check-bundle-size.js` | `npm run lint` | Bündelgrössen (gzip) unter `scripts/checks/bundle-budget.json` | ein Budget unter der gemessenen Grösse |
| `scripts/checks/check-test-strictness.js` | `npm run typecheck:tests` | Tests mit `strictNullChecks` und `noImplicitAny`, ausser den alten Dateien in `test/strictness-exceptions.json`; die Liste wird nur kürzer | ein neuer Test mit untypisiertem Parameter |
| `scripts/checks/check-compat.js` | `npm run lint` | jeder Ausweichweg für eine frühere Fassung steht mit `removeAfter` in `compat.json` und ist noch nicht fällig | `package.json` auf 3.0.0, solange `compat: role-beides` im Code steht |
| `scripts/checks/check-renamed-variables.js` | `npm run lint` | die alten Variablennamen in `compose.yaml` (`${NEW:-${OLD}}`) und `scripts/ops` (`setting NEU ALT`) sind genau die aus `variables` von `env-renamed-variables` in `compat.json`, die auch der Server liest | ein neues `${X_DIR:-${X_ORDNER}}` in `compose.yaml` ohne Eintrag → lint rot |
| `scripts/checks/check-licenses.js` | `npm run lint` | jedes ausgelieferte npm-Paket (Produktionsabhängigkeiten, `license` aus `node_modules`) und jede Datei unter `public/vendor` steht unter einer Lizenz der Positivliste in `licenses.json`, verträglich mit AGPL-3.0-or-later; der Bau schreibt dieselbe Liste für den Dialog „Open-Source-Lizenzen“ | ein Produktionspaket unter GPL-2.0-only → lint rot (`test/ops/check-licenses.test.js`) |
| `scripts/checks/check-system-frames.js` | `npm run lint` | jeder Aufruf von `asSystem`, `inSystemContext` und `inSystemFrame` (Zeilenschutz aufgehoben) steht mit Begründung in `scripts/checks/system-frames.json` | ein neues `asSystem(db, '…', accounts.foo)` ohne Eintrag → lint rot |
| `scripts/checks/check-counter-checks.js` | `npm run lint` | jede Gegenprobe im Testkopf nennt einen existierenden Test | `→ red: “ein Test, den es nicht gibt”` |
| `scripts/checks/check-test-names.js` | `npm run lint` | Testdateien heissen nach dem, was sie prüfen: kein Name und kein Kopf nennt eine Review-Runde, Welle, einen Block oder eine Befundnummer; fachliche Wörter wie bcrypt-„rounds“ bleiben erlaubt | `test/ui/ux-wave2-browser.test.js` oder „UX review 30 (N4)“ im Testkopf |
| `../tools/counterchecks/check.js`, `run.js`, `stale-heads.js` | CI (`counterchecks.yml`) | Gegenproben als Patches unter `test-counterchecks/`: neue und geänderte Tests nennen eine im Kopf; Tests zu Sicherheit, Geld, Datenverlust und Abgleich haben sie als Patch, jeder Patch passt und macht seinen Test rot (Ablauf in `docs/CONTRIBUTING-RULES.md`) | ein geänderter Test unter `test/security` ohne `test-counterchecks/<Pfad>/A.patch` |
| `scripts/checks/check-deprecated.js` | `npm run typecheck:frontend` | die Oberfläche liest kein veraltetes Vertragsfeld | `settings.price_cache_ttl` in `public/js` |
| `scripts/checks/check-facade-width.js` | `npm run lint` | eine Fassade (`area.ts`) hat höchstens 45 Dienste, ohne Ausnahmeliste; ein breiterer Bereich teilt sich in Teilbereiche | `MAX_SERVICES` unter der breitesten Fassade |
| `scripts/checks/check-comment-history.js` | `npm run lint` | Kommentare sagen das Warum, nicht die Geschichte: keine Daten, Runden, «used to», «previously» und keine Messwerte; ein fachliches Datum steht mit Grund in der Ausnahmeliste | `// fixed before round 30` in `src/infra/clock.ts` |
| `scripts/checks/check-names.js` | `npm run lint` | kein exportierter Name unter drei Zeichen (ausser `t` und den Sprachcodes), kein deutscher deklarierter Name; Objektschlüssel und Eigenschaften zählen nicht, dort stehen gespeicherte Werte und Leitungsnamen | `export const xy` oder `const anzahlTeile` in `src/infra/clock.ts` |
| `scripts/checks/check-frontend-types.js` | `npm run typecheck:frontend` | kein `any` in einem JSDoc-Typ der Oberfläche; JSDoc-Casts `/** @type {X} */ (…)` höchstens bis zur Obergrenze, die nur sinkt (Wächter wie `instanceof`, `elementById`, `queryOne` statt Cast) | ein `/** @type {any} */ (x)` in `public/js` |
| `scripts/checks/check-file-length.js` | `npm run lint` | keine Quelldatei über 700 Zeilen (bis dahin fragt die Prüfung: ein Thema oder zwei?), in Server, Skripten und Oberfläche; ausgenommen nur Erzeugtes und Fremdcode, je mit dem Befehl, der es schreibt | eine 701. Zeile in `src/infra/config.ts` |
| `scripts/checks/check-locale-texts.js` | `npm run lint` | Oberflächentexte: Menüpfade, alte Namen, keine toten Schlüssel | ein Schlüssel, den kein Code liest |
| `scripts/checks/check-contrast.js` | `npm run lint` | Farb-Tokens aller Designs, hell und dunkel: Text ≥ 4,5:1, Diagrammlinien und Feldränder ≥ 3:1 | `--mut` im Design «brick» wieder `#52606f` (4,32:1 auf dem Seitengrund) |
| `scripts/checks/check-security-doc.js` | `npm run lint` | Zahlen in `docs/SECURITY-DESIGN.md` gleich dem Code | eine markierte Zahl nur im Dokument geändert |
| `scripts/checks/check-table-owners.js` | `npm run deps` | Tabellen schreibt und liest nur ihr Besitzer | `INSERT` in eine fremde Tabelle |
| `scripts/checks/check-unused.js` | `npm run deps` (knip) | keine unbenutzten Dateien und Exporte; ein Export, den nur ein Test oder ein Skript liest, trägt `@internal`, und die Marke wird rot, sobald keiner den Namen mehr liest | ein Export, den nur die eigene Datei oder ein Test benutzt |
| `scripts/generate/contract-naming.js` | `npm run contract` | Leitungsnamen snake_case, Aufzählungswerte nicht deutsch | ein Feld `setNummer` |
| `scripts/generate/contract-opaque.js` | `npm run contract` | kein Vertragsfeld ohne Schema | `z.unknown()` in einer Antwort |
| `scripts/frontend-checks.js` | `npm run build` | jeder Handler im Markup ist registriert | `data-action="x"` ohne Eintrag |
| `../.github/scripts/release-guard.js` | `web-ci.yml` | Freigabe-Eigenschaften, die zizmor nicht prüft | ein Release-Workflow ohne Pflichteigenschaft |
| **Leistung** | | | |
| `scripts/ops/loadtest.js --latency`, `scripts/ops/latency-budget.json` | CI (`web-ci.yml`, Job `perf-budget`) | p95 von Galerie (auch nach Wert), GuV, Finanzübersicht (auch mit Teilen und Figuren), Wertkurve und Datenexport bei 5000 Sets und 100 000 Teilen | eine Wertsortierung, die wieder jede Seite neu bewertet |
| `scripts/ops/loadtest.js --concurrent`, `loadtest-budget.json` (`concurrent`) | CI (`web-ci.yml`, Job `load-concurrent`, Pflicht über `test`) | 50 gleichzeitige Nutzer: Listen p95 < 250 ms, keine Fehler, Event-Loop-Verzögerung p99 < 50 ms, auch während des Katalog-Imports | eine Liste, die unter Last eine Verbindung pro Zeile nimmt |
| `test/db/query-budget-db.test.js` (`X-Query-Count`, `QUERY_BUDGET`) | `npm test` | Anweisungen je Lese-Endpunkt wachsen nicht mit der Sammlung, höchstens 40 | eine Abfrage je Zeile (N+1) |
| `test/db/explain-gate-db.test.js` | `npm test` | kein Seq Scan auf Tabellen pro Konto in den Plänen der Haupt-Lesezugriffe (200 Konten, nach `ANALYZE`) | ein fehlender Index auf `user_id` |
| `test/collection/csv-import-budget-db.test.js` | `npm test` | Katalog-Import: Dauer anteilig unter 60 s, Spitzen-RSS unter 300 MB | `INSERT` zu 50 Zeilen statt Blöcken |
| `lighthouserc.json`, `lighthouserc.mobile.json`, `../.github/scripts/lighthouse.sh`, `lighthouse-collect.js` | CI (`web-ci.yml`, Job `lighthouse`, Pflicht über `test`) | angemeldet gegen die Demo (21 000 Teile), alle Hauptansichten: fünf Läufe je Seite, fünfzehn, wenn die Blockierzeit höchstens 30 % über oder unter ihrer Limite liegt, jede Kennzahl nach ihrem eigenen Median über alle Läufe: Desktop LCP < 1,2 s, CLS < 0,02, TBT < 100 ms; Handy mit Drosselung LCP < 2,5 s, CLS < 0,1, TBT < 200 ms; Barrierefreiheit 100. Das Handy hat eine feste Geschwindigkeit (`benchmarkIndex` 650, also Multiplikator 4 auf einem Runner mit Index 2600): `lighthouse-collect.js` zeichnet jeden Lauf auf, misst den Runner vor, bei und nach dessen Start, bewertet die Aufzeichnung mit dem Multiplikator des Mittelwerts, wiederholt einen Lauf, währenddem sich die Geschwindigkeit mehr als verdoppelte oder halbierte, und endet ausserhalb von Index 1040 bis 5200 rot; Geschwindigkeit und Multiplikator stehen neben den Medianen | ein Galeriebild ohne feste Grösse (CLS) |
| `stryker.config.json` (`npm run mutation`) | CI (`web-mutation.yml`, nächtlich) | Mutationsscore ≥ 80 % in `src/finances`, `src/parts`, `src/sets` | ein Vergleich `<`, dessen `<=` kein Test bemerkt |
| `web-ci.yml`, Schritt „Duration of the suite“ | CI (Job `test`) | die volle Suite (langsamster Teil) unter 15 Minuten | eine Testdatei, die einen Teil über die Grenze schiebt |
| **Typen** | | | |
| `tsconfig.json` | `npm run typecheck` | Server streng | ein unbenutzter Parameter |
| `tsconfig.frontend.json`, `tsconfig.frontend-scripts.json` | `npm run typecheck:frontend` | Oberfläche über JSDoc (`checkJs`), streng | ein falscher Feldname aus `contract.d.ts` |
| `tsconfig.test.json` | `npm run typecheck:tests` | Tests über JSDoc, ohne `noImplicitAny`/`strictNullChecks` | ein Aufruf mit falscher Stelligkeit |
| **Abdeckung** | | | |
| `scripts/coverage-limits.json` | `npm run coverage`, CI (`scripts/coverage.js`) | Mindestabdeckung je Teil (gesamt, Server, Klienten, Aufträge, Oberfläche) | ein Teil fällt unter seine Grenze |
| **Vertrag** | | | |
| `npm run contract` + `git diff --exit-code` | CI (`web-ci.yml`) | erzeugte Dateien (OpenAPI, `contract.d.ts`, Kotlin, `shared/api-usage.json`) sind aktuell | eine Vertragsänderung ohne neu erzeugte Dateien |

`scripts/ops/check-archive.sh` und `scripts/ops/check-image.sh` prüfen im Betrieb (Sicherungsarchiv,
Image-Signaturen), nicht die Struktur des Codes.

## Warum die Prüfskripte eigener Code bleiben

Jedes Skript unter `scripts/checks/` wurde am 17.12.2026 gegen Biome (Regeln und Grit) und
dependency-cruiser gehalten. Keines liess sich ohne Verlust ersetzen:

| Skript | Was ein Werkzeug nicht kann |
|---|---|
| `check-api-contract.js` | fragt einen laufenden Server ab; statische Werkzeuge sehen keine Antworten |
| `check-bundle-size.js` | misst gzip-Grössen der gebauten Bündel |
| `check-compat.js` | vergleicht `compat.json` mit der Version in `package.json` und den Markern im ganzen Baum |
| `check-contrast.js` | rechnet Kontrastverhältnisse aus den Farb-Tokens |
| `check-counter-checks.js` | prüft, dass Testnamen im Testkopf als Test existieren (dateiübergreifend) |
| `check-test-names.js` | liest Dateinamen und Testköpfe; Biome sieht weder Dateinamen noch den Text von Kommentaren |
| `check-deprecated.js` | kennt die als veraltet markierten Vertragsfelder; tsc meldet `@deprecated` nicht als Fehler |
| `check-facade-width.js` | zählt Dienste je `area.ts` (auch in Teilbereichen) gegen die feste Grenze; Grit zählt nicht |
| `check-comment-history.js` | Biome-Grit sieht Kommentare nicht (sie sind Trivia, kein Knoten); das Skript liest sie mit einem kleinen Lexer |
| `check-names.js` | Biomes `useNamingConvention` prüft die Schreibweise, nicht Länge und Sprache; das Skript liest die Deklarationen mit swc |
| `check-frontend-types.js` | tsc kennt kein Verbot für `any` in JSDoc und zählt keine Casts; das Skript zählt beide |
| `check-file-length.js` | eine Grenze für alle Verzeichnisse samt `scripts/`, mit einer Ausnahmeliste, die je Eintrag den erzeugenden Befehl nennt |
| `check-licenses.js` | liest die Lizenzfelder aller ausgelieferten Pakete; Biome und knip kennen keine Lizenzen |
| `check-locale-texts.js` | prüft Oberflächentexte und tote Schlüssel gegen den Code |
| `check-rules.js` | hält `rules.json`, diese Seite und die Dateien im Gleichschritt |
| `check-security-doc.js` | vergleicht Zahlen in `docs/SECURITY-DESIGN.md` mit dem Code |
| `check-renamed-variables.js` | Grit sieht weder YAML noch Shell, und die Liste muss mit `compat.json` übereinstimmen |
| `check-system-frames.js` | Grit fände `asSystem(…)`, aber nicht die Liste mit Begründung je Aufruf |
| `check-table-owners.js` | liest Tabellennamen aus SQL-Texten; dependency-cruiser sieht nur Importe |
| `check-test-strictness.js` | lässt tsc je Datei streng laufen, ausser einer Liste, die nur schrumpft |
| `check-unused.js` | ruft knip auf; ist schon das Werkzeug |

`layers.js` und `table-owners.js` sind Daten für dependency-cruiser bzw. `check-table-owners.js`,
keine eigenen Prüfungen.
