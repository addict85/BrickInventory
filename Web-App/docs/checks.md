# Strukturprüfungen der Web-App

Was ein Werkzeug statt eines Tests prüft, je mit Zweck und einem Beispiel, das rot wird.
Die eigenen Regeln stehen als Daten in `scripts/checks/rules.json`; `scripts/checks/check-rules.js`
verlangt, dass jede dort genannte Datei auch hier vorkommt.

| Prüfung | Werkzeug | Zweck | Beispiel für einen Verstoss |
|---|---|---|---|
| **Biome-Plugins** (`biome.json`, `biome/*.grit`) | `npm run lint` | | |
| `biome/clock.grit` | Biome | Zeit nur über `k.clock` / `d.clock` (auch in `routes/`, `startup/`, `jobs/`) | `Date.now()` in einem Dienst |
| `biome/config-at-start.grit` | Biome | `config()` nur beim Start lesen | `config()` in einem Dienst |
| `biome/genitive-names.grit` | Biome | keine wörtlich übersetzten deutschen Genitive in Namen | `keyTheRequest` |
| `biome/german-identifiers.grit` | Biome | keine deutschen Wörter in Bezeichnern (ganze Wörter; gespeicherte Namen in einer Liste in der Regel) | `listeOhneEintrag` |
| `biome/german-names.grit` | Biome | Bezeichner und Werte englisch | eine Variable `merkliste` |
| `biome/numeric-row-fields.grit` | Biome | Geld und Mengen in Zeilentypen sind Zahlen | `avg_purchase_price: string \| null` |
| `biome/one-channel.grit` | Biome | ein Kontokanal, Ereignisse über `src/infra/event.ts` | ein zweites `AsyncLocalStorage` |
| `biome/one-transaction-form.grit` | Biome | eine Form der Arbeitseinheit: `k.transact(t => …)` | `db.transaction()` in einem Dienst |
| `biome/outbound-http.grit` | Biome | ausgehendes HTTP nur über `src/infra/fetch.ts` | globales `fetch()` in `src/` |
| `biome/password-check.grit` | Biome | Passwörter an einer Stelle vergleichen | `argon2.verify()` ausserhalb `passwordHash.ts` |
| `biome/relative-import-type.grit` | Biome | keine relativen `import('./x').T` in Typen | `import('./context').X` |
| `biome/row-names.grit` | Biome | eine Zeile heisst nicht `z` | `const z = rows[0]` |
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
| `scripts/checks/check-compat.js` | `npm run lint` | jeder Ausweichweg für eine frühere Fassung steht mit `removeAfter` in `compat.json` und ist noch nicht fällig | `package.json` auf 2.0.0, solange `compat: role-beides` im Code steht |
| `scripts/checks/check-system-frames.js` | `npm run lint` | jeder Aufruf von `asSystem`, `inSystemContext` und `inSystemFrame` (Zeilenschutz aufgehoben) steht mit Begründung in `scripts/checks/system-frames.json` | ein neues `asSystem(db, '…', accounts.foo)` ohne Eintrag → lint rot |
| `scripts/checks/check-comment-symbols.js` | `npm run lint` | in Kommentaren genannte Namen gibt es noch, auch blosse Aufrufe und die Gegenproben in Testköpfen | `// siehe ladeSets()` nach der Umbenennung |
| `scripts/checks/check-counter-checks.js` | `npm run lint` | jede Gegenprobe im Testkopf nennt einen existierenden Test | `→ red: “ein Test, den es nicht gibt”` |
| `scripts/checks/check-deprecated.js` | `npm run typecheck:frontend` | die Oberfläche liest kein veraltetes Vertragsfeld | `settings.price_cache_ttl` in `public/js` |
| `scripts/checks/check-facade-width.js` | `npm run lint` | eine Fassade (`area.ts`) hat höchstens 30 Dienste, ohne Ausnahmeliste; ein breiterer Bereich teilt sich in Teilbereiche | fünf Dienste mehr in `src/account/login/area.ts` |
| `scripts/checks/check-imports.js` | `npm run lint` | eine Importanweisung pro Modul | zwei Wert-Importe aus derselben Datei |
| `scripts/checks/check-locale-texts.js` | `npm run lint` | Oberflächentexte: Menüpfade, alte Namen, keine toten Schlüssel | ein Schlüssel, den kein Code liest |
| `scripts/checks/check-contrast.js` | `npm run lint` | Farb-Tokens aller Designs, hell und dunkel: Text ≥ 4,5:1, Diagrammlinien und Feldränder ≥ 3:1 | `--mut` im Design «brick» wieder `#52606f` (4,32:1 auf dem Seitengrund) |
| `scripts/checks/check-security-doc.js` | `npm run lint` | Zahlen in `docs/SICHERHEIT.md` gleich dem Code | eine markierte Zahl nur im Dokument geändert |
| `scripts/checks/check-table-owners.js` | `npm run deps` | Tabellen schreibt und liest nur ihr Besitzer | `INSERT` in eine fremde Tabelle |
| `scripts/checks/check-unused.js` | `npm run deps` (knip) | keine unbenutzten Dateien und Exporte | ein Export, den niemand importiert |
| `scripts/generate/contract-naming.js` | `npm run contract` | Leitungsnamen snake_case, Aufzählungswerte nicht deutsch | ein Feld `setNummer` |
| `scripts/generate/contract-opaque.js` | `npm run contract` | kein Vertragsfeld ohne Schema | `z.unknown()` in einer Antwort |
| `scripts/build-frontend.js` | `npm run build` | jeder Handler im Markup ist registriert | `data-action="x"` ohne Eintrag |
| `../.github/scripts/release-guard.js` | `web-ci.yml` | Freigabe-Eigenschaften, die zizmor nicht prüft | ein Release-Workflow ohne Pflichteigenschaft |
| **Leistung** | | | |
| `scripts/ops/loadtest.js --latency`, `scripts/ops/latency-budget.json` | CI (`web-ci.yml`, Job `perf-budget`) | p95 von Galerie (auch nach Wert), GuV, Finanzübersicht und Datenexport bei 5000 Sets und 100 000 Teilen | eine Wertsortierung, die wieder jede Seite neu bewertet |
| `lighthouserc.json`, `../.github/scripts/lighthouse.sh` | CI (`lighthouse.yml`) | angemeldet gegen die Demo: LCP < 2,0 s, CLS < 0,05, TBT < 200 ms für Galerie, Finanzen und Setdetail | ein Galeriebild ohne feste Grösse (CLS) |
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
| `check-comment-symbols.js` | vergleicht Namen in Kommentaren mit den Bezeichnern aller Dateien; Grit sieht nur eine Datei |
| `check-compat.js` | vergleicht `compat.json` mit der Version in `package.json` und den Markern im ganzen Baum |
| `check-contrast.js` | rechnet Kontrastverhältnisse aus den Farb-Tokens |
| `check-counter-checks.js` | prüft, dass Testnamen im Testkopf als Test existieren (dateiübergreifend) |
| `check-deprecated.js` | kennt die als veraltet markierten Vertragsfelder; tsc meldet `@deprecated` nicht als Fehler |
| `check-facade-width.js` | zählt Dienste je `area.ts` (auch in Teilbereichen) gegen die feste Grenze; Grit zählt nicht |
| `check-imports.js` | Biome hat keine Regel gegen doppelte Importe; `organizeImports` würde zusätzlich jede Datei umsortieren |
| `check-locale-texts.js` | prüft Oberflächentexte und tote Schlüssel gegen den Code |
| `check-rules.js` | hält `rules.json`, diese Seite und die Dateien im Gleichschritt |
| `check-security-doc.js` | vergleicht Zahlen in `docs/SICHERHEIT.md` mit dem Code |
| `check-system-frames.js` | Grit fände `asSystem(…)`, aber nicht die Liste mit Begründung je Aufruf |
| `check-table-owners.js` | liest Tabellennamen aus SQL-Texten; dependency-cruiser sieht nur Importe |
| `check-test-strictness.js` | lässt tsc je Datei streng laufen, ausser einer Liste, die nur schrumpft |
| `check-unused.js` | ruft knip auf; ist schon das Werkzeug |

`layers.js` und `table-owners.js` sind Daten für dependency-cruiser bzw. `check-table-owners.js`,
keine eigenen Prüfungen.
