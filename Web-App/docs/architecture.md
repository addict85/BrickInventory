# Architektur der Web-App

Wo was hingehört. Die Regeln selbst prüfen Werkzeuge: Importe und Schichten
`.dependency-cruiser.cjs` mit der Rangfolge aus `scripts/checks/layers.js` (`npm run deps`),
Verbote im Code Biome (`biome.json`, `biome/*.grit`), Typen `tsc` (streng), Freigabe-
und Workflow-Eigenschaften `.github/scripts/release-guard.js`. `npm run lint` prüft
dazu, dass die Gegenproben der Tests (`scripts/checks/check-counter-checks.js`) und die in
Kommentaren genannten Namen (`scripts/checks/check-comment-symbols.js`) noch existieren. Die Übersicht
aller eigenen Regeln mit Werkzeug und Gegenprobe steht als Daten in `scripts/checks/rules.json`
(vollständig gehalten von `scripts/checks/check-rules.js`), lesbar mit Beispielen in
[`docs/checks.md`](checks.md).

## Sprachen und Typprüfung

| Teil | Sprache | Geprüft durch | Gebaut durch |
|---|---|---|---|
| Server (`server.ts`, `src/`, `routes/`, `jobs/`, `db/`, `clients/`, `startup/`) | TypeScript | `npm run typecheck` (`tsconfig.json`, streng) | `scripts/build-ts.js` (esbuild) nach `dist/` |
| Oberfläche (`public/js/`, `public/i18n.js`) | JavaScript mit JSDoc-Typen, ES-Module | `npm run typecheck:frontend` (`tsconfig.frontend.json`, `checkJs`, streng; die zwei klassischen Skripte über `tsconfig.frontend-scripts.json`) | `scripts/build-frontend.js` (esbuild) zum Bündel |
| Tests (`test/`) | JavaScript, CommonJS | `npm run typecheck:tests` (`tsconfig.test.json`, `checkJs`, streng; `noImplicitAny` und `strictNullChecks` über `scripts/checks/check-test-strictness.js` für alle Dateien ausser der schrumpfenden Liste `test/strictness-exceptions.json`) | laufen gegen `dist/` (`buildAndRequire`) |
| Werkzeuge (`scripts/`) | JavaScript, CommonJS | Biome; die von der Oberfläche geladenen über `tsconfig.frontend-scripts.json` | — |

Die Typen des API-Vertrags kommen für alle drei aus einer Quelle: `src/contract`
(zod) für den Server, das daraus erzeugte `frontend-types/contract.d.ts` für
Oberfläche und Tests. Eigene Typen der Oberfläche stehen in `frontend-types/ui.d.ts`
und `api.d.ts`, Ergänzungen fremder Pakete in `types/augmentations.d.ts`.

`scripts/` ist nach Zweck geteilt: `checks/` (Prüfungen für `npm run lint`/`deps`, mit
ihren Daten wie `rules.json` und `layers.js`), `generate/` (alles, was Dateien erzeugt:
Vertrag, Kotlin-Typen, Wortlisten, Schema-Abzug), `ops/` (Betrieb: Sicherung, Schlüssel,
Zertifikate, Lasttest, Demo). Bau und Testlauf (`build-ts.js`, `build-frontend.js`, `version.js`,
`test-run.js`, `coverage.js`) bleiben oben. Die Betriebsskripte unter ihrem alten Pfad
(`scripts/ops/backup.sh` …) leiten nur noch weiter (`compat.json`, `script-old-paths`).

**Warum die Oberfläche JavaScript bleibt:** Der Browser lädt genau den Code, den
jsdom und Chrome in den Tests ausführen; esbuild bündelt nur. JSDoc mit `checkJs`
gibt dieselbe Strenge wie TypeScript (unbenutzte Parameter und fehlende Rückgaben
sind Fehler), ohne einen zweiten Übersetzungsschritt zwischen Quelle und dem, was
die Tests prüfen. Eine Umstellung auf TypeScript bringt erst dann
etwas, wenn Typen vorkommen, die JSDoc nicht ausdrückt; bisher ist das nicht so.
Die Tests bleiben aus demselben Grund JavaScript: Sie laden die gebauten Module
wie der Betrieb.

## Prozesse

| Rolle (`ROLE`) | Aufgabe |
|---|---|
| `web` | HTTP: Oberfläche (`public/`), API unter `/api/v2`, Bild-Proxy, `/metrics` |
| `jobs` | Hintergrundarbeit aus der Tabelle `jobs`, Zeitpläne |
| `both` | beides in einem Prozess (Entwicklung, kleine Installationen); der alte Wert `beides` gilt weiter; im Betrieb verweigert der Start ohne `ROLE_COMBINED_CONFIRMED=1` |

Prozesse sprechen über PostgreSQL miteinander (Tabellen, `LISTEN/NOTIFY` über
`db/pgNotify.ts`), nicht über Speicher; mehrere Web-Prozesse auf einer Datenbank
sind vorgesehen. Was über Prozesse gelten muss (Anfragebudget `api_budget`,
PDF-Tickets, Anmelde- und Gutscheinbremsen, Idempotenz), steht in der Datenbank;
Zwischenspeicher leert jeder Prozess auf ein `NOTIFY`. Bewusst prozessweiter
Zustand nennt seinen Grund in `REASONS` (`src/infra/processWide.ts`).

## Schichten

```
server.ts         startet nur: Konfiguration, Datenbank, Jobs, Metriken, Herunterfahren
startup/          baut ein: app.ts (buildApp, ROUTERS), wiring.ts (buildServices)
routes/           HTTP: Eingabe über den Vertrag, Dienst rufen, antworten
jobs/             Auftrags-Worker und Bearbeitertabelle, keine Fachlogik
src/<bereich>/    Dienste (Fachlogik), repository (SQL), http/ (HTTP-Seiten des Bereichs)
db/, clients/     Datenbank und Aussenwelt
src/http/         HTTP-Hülle: Fehlerantwort, Upload, Drossel, Metriken, Vertragsrouter
src/contract/     der API-Vertrag (zod) und die Wertformate, die er mit den Bereichen teilt (Setnummer,
                  Gutscheinnummer, Geldbetrag money.ts, Eingaben input.ts, CSV-Format csvFormat.ts)
src/infra/        Technik ohne Fachwissen: Fehler, Konfiguration, Protokoll, Abruf nach draussen, Uhr,
                  einfache Lesehilfen für Anfragewerte (validate.ts: IDs, JSON, Adressen, Schalter)
src/i18n/         unterste Stufe: Fehler-, Mail- und PDF-Texte Deutsch/Englisch, nur Daten
```

- Ein Bereich importiert nur Bereiche tieferer Stufen (`LEVELS` in
  `scripts/checks/layers.js`), andere nur über seine `index.ts`.
- `src/infra` kennt keinen Bereich (`infra-knows-no-domain`). Ein Format, das
  Klienten und tiefe Bereiche mit dem Vertrag teilen (Setnummer, Gutscheinwerte,
  Geldbeträge, Teilenummern und Farben, das CSV-Format), steht in `src/contract`; was nur ein Bereich braucht (Passwortregel,
  Startpasswort), bei ihm.
- Jeder Bereich hat eine Fabrik (`createX` in `area.ts`) und einen Kontext
  (`context.ts`): gebundene Repositories, Dienste tieferer Bereiche,
  `k.config`, `k.clock` und die Arbeitseinheit. Ein Dienst nimmt den Kontext als
  ersten Parameter und holt alles daraus. `startup/wiring.ts` baut alle Bereiche
  in `buildServices`; Server und Tests rufen dieselbe Funktion.
- Routen sind Fabriken (`buildXRouter(d)`), rufen Dienste nur über `d`, fangen
  nichts (`biome/thin-routes.grit`) und fassen keine Dateien an (`routes-no-file-system`); den
  Fehlerweg hängt nur `startup/app.ts` an. Entscheidungen wie Drosselung, Empfänger oder ob der
  Einrichtungsassistent offen ist, trifft der Dienst (`src/management/setup/setupWizard.ts`), nicht die Route.
- Mehrstufiges Schreiben ist ein Dienst mit `k.transact(async t => …)`; der Rumpf
  schreibt nur über `t` (`biome/transaction-body.grit`), Repositories nehmen den
  `tx` des Aufrufers. Eine Abfrage am ungebundenen Zugang mitten in einer
  Transaktion wirft `UnboundQuery`.
- SQL steht nur in `src/<bereich>/repository*` und `db/`
  (`biome/sql-in-repositories.grit`); Abrufe nach draussen nur über
  `src/infra/fetch.ts`, Klienten nur über `src/externalSources/sources.ts`.
- Zeit über `k.clock` (Routen, Start und Auftragsworker: `d.clock`, reine Funktionen bekommen
  `now`; `biome/clock.grit` gilt für `src/`, `routes/`, `startup/`, `jobs/`, `db/` und `clients/`),
  Konfiguration über `k.config` (Routen: `d.config`); `config()` liest nur der Start
  (`biome/config-at-start.grit`).
- Einstellungen: `src/settings/registry.ts` hält je Schlüssel Bereich (global oder Konto),
  Vorgabe, Leser und Regel. Leser holen globale Werte typisiert über
  `settings.globalSetting(key)` statt mit eigener Vorgabe; ein Kontoschlüssel ohne Eintrag wird
  nicht geschrieben. Die Regeln der globalen Werte stehen in `src/contract/globalRules.ts`,
  weil der Vertrag sie veröffentlicht.

## Aufbau eines Bereichs

Jeder Bereich unter `src/<bereich>/` folgt derselben Vorlage:

```
index.ts         öffentliche Seite: andere importieren nur sie (dazu readPort.ts, readModel.ts, http/index.ts)
area.ts          Fabrik createX (buildArea) mit den gebundenen Diensten
context.ts       Abhängigkeiten und gebundene Repositories (k)
<name>.ts        Dienste, Fachlogik; Gruppen dürfen Unterordner bilden (finances/calculation/)
repository/      SQL über die eigenen Tabellen, eine Datei je Tabellengruppe
readPort.ts      SQL-Bausteine über die eigenen Tabellen für höhere Bereiche (optional)
readContract.ts  Form der Bausteine höherer Bereiche, die dieser liest (optional)
readModel.ts     Form der Zeilen, die höhere Besitzer liefern (optional)
http/            Express-Seite des Bereichs, wenn sie nicht in routes/ gehört; nach aussen nur http/index.ts (optional)
jobs.ts          die Auftragsarten des Bereichs (optional)
```

Durchgesetzt wird das Wesentliche von Werkzeugen: SQL nur in `repository/` und
`readPort.ts` (`biome/sql-in-repositories.grit`), Express nur in `routes/`,
`src/http/` und `src/<bereich>/http/` (`express-only-at-http-edge`), fremde Bereiche
nur über `index.ts` und `http/index.ts` (`area-only-via-index`, für `routes/`, `jobs/`, `startup/`
und `server.ts` `outer-only-via-index`). Ohne `repository/` bleiben Bereiche
ohne Datenbankzugriff: `mail` (verschickt nur) und `profile` (liest über das Konto). `jobQueue`
ist die Warteschlange selbst; ihr `jobs.ts` ist das Verzeichnis aller Nutzlasten,
nicht eine Auftragsart. `src/infra`, `src/http`, `src/contract` und `src/i18n` sind
keine Bereiche, sondern die Stufen darunter.

Ein grosser Bereich darf Teilbereiche mit eigener `index.ts` bilden, wenn ein Teil eine
eigene Aufgabe hat, aber Kontext und Repositories mit dem Rest teilt. Das Konto ist so
geschnitten (`ACCOUNT_LAYERS` in `scripts/checks/layers.js`, von unten nach oben):

| Teilbereich | Aufgabe | Fassade in `Services` |
|---|---|---|
| `credentials/` | Hashing (bcrypt, argon2, Worker-Pool), Passwortregel, Startpasswort, Anmelde- und Zielbremsen | — |
| `session/` | Browser-Sitzungen: Digest, Fristen, Sitzungsversion | — |
| `deviceAuth/` | App-Zugang: Token, Rotation, Token-Cache, QR-Kopplung | — |
| `accesses/` | Sitzungen und Zugänge des eigenen Kontos und ihr gemeinsames Ende | `accesses` |
| `accounts/` | Konten, Profil, Entfernen, Verwaltungsprotokoll | (über `account`) |
| `login/` | Anmeldeprüfung, was danach folgt, Hinweise auf neue Geräte | `login` |
| `registration/` | Registrierung, Bestätigungs- und Rücksetzlinks, erster Verwalter | `registration` |
| `admin/` | Verwalter an fremden Konten, Übernahmen | `accountAdmin` |

Unter allen liegt der Kern im Wurzelordner (`ACCOUNT_KERNEL`: `context.ts`, `readPort.ts`,
`accountNotice.ts`, `accountLock.ts`, `nameRules.ts`, `repository/`); darüber `area.ts`
(baut alle Fassaden über dieselben Abhängigkeiten, `buildAccountArea`, und die Fassade
`account`), `index.ts`, `sideRuns.ts` und `jobs.ts`. dependency-cruiser hält den Schnitt:
`account-layer:<teil>` (nur tiefere Teilbereiche), `account-<teil>-only-via-index`,
`account-kernel-below-sub-areas` und `account-sub-areas-reach-only-the-kernel`. Die
HTTP-Seite (`account/http/`) nimmt `AccountEdge` (`account`, `login`, `accesses`).

Eine Fassade bleibt schmal: `scripts/checks/check-facade-width.js` (in `npm run lint`) zählt die
Dienste jeder `area.ts`, auch in Teilbereichen, und lässt ohne Ausnahme höchstens 30 zu. Wird ein
Bereich breiter, bekommt eine Aufgabe einen Teilbereich `src/<bereich>/<teil>/` mit eigener `area.ts`
und `index.ts` (`SUB_AREAS` in `scripts/checks/layers.js`). Er baut seine Fassade mit dem `access`
der Wurzel über dieselben Abhängigkeiten (Compartments, Zustand) und steht unter eigenem Schlüssel
in `Services`; die `area.ts` der Wurzel gibt alle Fassaden zusammen heraus. Seine Dienstdateien
liegen im Teilbereich, ausser die Wurzel liest sie selbst. dependency-cruiser hält den Schnitt:
`sub-area-only-via-index`, `sub-area-to-sibling-via-index`, `area-root-below-sub-areas`,
`sub-area-not-to-assembly`.

| Bereich | Teilbereich → Fassade |
|---|---|
| `jobQueue` | `tracking/` → `jobTracking` (verfolgte Aufträge), `state/` → `jobState` (Laufzustand, Zeitplan), `admin/` → `jobAdmin` |
| `catalog` | `bricklink/` → `bricklink` (Zuordnung, Preisführer), `pieces/` → `catalogPieces` (Teile, Figuren, Setinhalte) |
| `sets` | `csvImport/` → `setCsvImport`, `prices/` → `setPrices`, `instructions/` → `setInstructions` |
| `inventory` | `storage/` → `storageLocations`, `trash/` → `inventoryTrash` |
| `finances` | `alerts/` → `priceAlerts` |
| `shares` | `views/` → `guestViews` (je Gastseite ein Leser) |
| `images` | `misses/` → `imageMisses` |
| `management` | `setup/` → `instanceSetup` (Einrichtung, globales Speichern) |

## Aufrufrahmen

„Wer fragt“ steht an einer Stelle, im Aufrufrahmen (`src/infra/accountContext.ts`,
der einzige `AsyncLocalStorage`, `biome/one-channel.grit`): Die Anfrage setzt ihn
(`rememberRequest`), ein Auftrag ebenso (`runAsJobAccount`), Arbeit über Konten
betritt den Systemrahmen (`inSystemContext`). Daraus weist die Datenbankschicht je
Transaktion das Konto nach (`accountProof`, `contextProof` in `db/transaction.ts`):
eine Anfrage mit ihrer Sitzungs-ID oder ihrem Token (`prove_account`), ein Auftrag
mit `assert_account`, das nur die Jobs-Rolle darf. Das Konto gehört zur Verbindung,
nicht zu einem Dienst; es durch jede Signatur zu reichen, machte keine Abfrage
richtiger. Dienste bekommen den Anfragenden trotzdem als `uid`, und der Haushalt
prüft, dass es das Konto des Rahmens ist (`checkRequester`, sonst `ForeignAccount`).

## Fehler

- Eine Absage ist ein `DomainError` mit `ErrorKind` (`failDomain()`,
  `notFound()`); den Status wählt nur `src/http/errorKind.ts`, die Antwort schreibt
  nur `errorResponse`, mit `request_id`. Dienste geben keine Absage als Ergebnis zurück.
- Lesepfade mit Teilen, die ausfallen dürfen, nehmen `attempts()` oder
  `Degradations` (`src/infra/result.ts`) und nennen sie in `degraded`.
- `logAndContinue` nur für Nebenwirkungen ohne Folgen fürs Ergebnis, mit einem
  englischen Kennwort (`'jobs:lease'`); ein Ersatzwert heisst `reportAndDeliver`.
  Stumme Fänge verbietet `biome/silent-catch.grit`.
- Signale sind Fehlerklassen (`StreamClosed`, `JobLost` …), keine Zeichenketten.

## Beobachtbarkeit

Jede Protokollzeile ist JSON auf stdout/stderr und landet gepuffert in `app_logs`,
mit der Kennung der Anfrage (`X-Request-Id`, von Caddy gesetzt). Metriken im
Prometheus-Format zählen HTTP je Routenmuster des Vertrags, Abrufe je Host,
Auftragsläufe; `/metrics` nur mit `METRICS_TOKEN` oder lokal.

## Zeilenschutz

Der Zeilenschutz (RLS) fängt einen vergessenen Filter auf `user_id`: In Tabellen
mit Kontodaten sieht die Laufzeitrolle nur Zeilen des Kontos, das die Datenbank in
dieser Transaktion selbst nachgewiesen hat (Migration 0150), und dessen direkten
Unterkonten; Zugangsdaten (Passkeys, zweiter Faktor, Tokens, Geräteschlüssel) nur
das Konto selbst. Eingeschleustes SQL wählt kein anderes Konto: Es bräuchte den
Klartext einer gültigen Sitzung oder eines Tokens. Der Gast einer Freigabe weist
statt eines Kontos seine Gastsitzung nach (`prove_share`, Migration 0156): Dann
bleibt `row_security_account()` leer, und nur die Regeln `share_read` (nur
`SELECT`, je Bereich) bzw. die maskierenden Views in `guest_read` (Migration 0157:
ohne Lagerort, Kaufpreise nur mit Erlaubnis) öffnen die Zeilen des Besitzers ([`sharing.md`](sharing.md)). Ohne Zeilenschutz sind `users`, `admin_log`, `rate_limit_attempts`,
`global_settings`, Kataloge und Zwischenspeicher; dort schützen der Filter im
Repository und die Rechte der Rolle (`postgres/app-role.sh`: kein `password_hash`,
keine `user_sessions`). Die Systemrolle (`BYPASSRLS`) sieht alles; was im
Systemrahmen läuft, prüft die Berechtigung selbst. Mehr in [`docs/SICHERHEIT.md`](../../docs/SICHERHEIT.md).

## Schema

Die Wahrheit sind die Migrationen in `db/migrations/`. Daraus erzeugt (nie von
Hand geändert, jeweils von einem Test gegen die Datenbank geprüft):
`db/base.sql` (Abbild für den Erststart), `db/schema-snapshot.sql` (Lesefassung
für Reviews), `db/rows.ts` (Zeilentypen für die Repositories). Für Aggregat- und
Join-Ergebnisse schreiben die Repositories die Zeilentypen selbst: `NUMERIC` kommt als
`number` (`db/database.ts`), Zählungen werden im SQL mit `::int` zur Zahl;
`biome/numeric-row-fields.grit` verbietet dort Geld- und Zählfelder als `string`. Welcher Test welches
Abbild prüft und die Lücke beim `pg_dump`-Versionsvergleich: `docs/ops/MIGRATIONS.md`,
„Zwei Schema-Abbilder“.

## Tabellen und Besitzer

Jede Tabelle hat einen Besitzer; nur sein Bereich schreibt hinein, andere rufen
dessen Dienst. Wer die Daten eines anderen Bereichs liest, wählt den Weg nach zwei
Fragen: Steht der Leser über oder unter dem Besitzer (`LEVELS` in
`scripts/checks/layers.js`)? Und braucht er die fremde Tabelle *in* seiner eigenen Abfrage
(Join, Filter, Zählung in einem Statement) oder nur fertige Zeilen?

| Leser | braucht | Weg | Beispiel |
|---|---|---|---|
| über dem Besitzer | Zeilen oder eine Antwort | Dienst des Besitzers (`k.<bereich>.…`) | Sammlung fragt `k.sets` |
| über dem Besitzer | die Tabelle in der eigenen Abfrage | Lese-Port des Besitzers `src/<besitzer>/readPort.ts` | `src/minifigs/repository/minifigsList.ts` mit `src/inventory/readPort.ts` |
| unter dem Besitzer | die Tabelle in der eigenen Abfrage | Form in `src/<leser>/readContract.ts`, `startup/wiring.ts` reicht die Lese-Ports der Besitzer hinein | Katalog: `CatalogReadContract` |
| unter dem Besitzer | nur Zeilen, die Rechnung soll kein fremdes SQL kennen | Lesemodell `src/<leser>/readModel.ts`, umgesetzt im Repository des Besitzers (`financeReadModel.ts`) | Finanzen lesen Bestand und Wunschliste |

Der Dienst ist der Normalfall; ein SQL-Baustein nur, wenn eine Abfrage sonst in
zwei Schritte zerfiele. Ein neuer Leser unter dem Besitzer nimmt das Lesemodell,
ausser er muss joinen. Ein Lese-Port enthält nur SQL über die Tabellen seines
Bereichs und importiert keinen Dienst; `db/` bleibt Infrastruktur (Pool, Migration,
Transaktionen, Zeilentypen, SQL-Helfer ohne Tabelle). dependency-cruiser hält die Ränder:
`read-model-implemented-by-owner`, `read-port-is-sql-only`, `db-is-infrastructure`,
`foreign-repository`; die Stufenregeln verbieten den Griff nach oben.

**Warum `src/inventory` die Bestandstabellen besitzt.** Wer die Tabelle `sets` sucht, sucht sie in
`src/sets`; sie gehört aber wie `parts`, `minifigs`, die Käufe (`*_acquisitions`), die Lagerorte und der
Papierkorb `src/inventory`. Diese Tabellen sind ein Modell: Die Menge leitet sich aus den Käufen ab, Teile
und Figuren eines Sets hängen mit Fremdschlüssel und Kaskade an seiner Zeile, Lagerort, Papierkorb,
Versionsprüfung und Haushaltsblick gelten für alle drei gleich. `inventory` steht deshalb unter `sets`,
`parts` und `minifigs` (`LEVELS`), die alle drei darauf bauen, und über `finances`, das den Bestand über
sein Lesemodell bekommt. `src/sets` besitzt nur, was allein das Set betrifft: eigene Anleitungen,
Nummern-Aliase und gemerkte Barcodes.

Die Besitzerkarte steht als Daten in `scripts/checks/table-owners.js` (Bereich → Tabellen), nicht hier:
`scripts/checks/check-table-owners.js` in `npm run deps` liest daraus und aus dem SQL-Text unter `src/` und
`db/`, was dependency-cruiser nicht sieht. Es meldet

- jede Tabelle aus `db/schema-snapshot.sql` ohne Besitzer (eine neue Tabelle bekommt mit ihrer
  Migration einen Eintrag),
- jedes `INSERT`, `UPDATE`, `DELETE`, `TRUNCATE` … auf eine fremde Tabelle (`WRITE_EXCEPTIONS` ist
  leer: auch die Zeitzone des Erfassungstags schreibt `src/settings` über `syncEntryTimeZone`, den
  `startup/database.ts` `schemaReady()` nach den Migrationen ruft),
- jedes `FROM`/`JOIN` auf eine fremde Tabelle ausserhalb eines `readPort.ts`, ausser es steht mit
  Grund in `READ_EXCEPTIONS`. Diese Liste schrumpft nur: ein Eintrag, der nichts mehr trifft, ist ein
  Fehler, und `READ_EXCEPTIONS_MAX` sinkt mit jedem entfernten Eintrag,
- Schreibzugriffe, deren Tabellenname aus einer Variablen kommt, wenn sie nicht in `DYNAMIC_WRITES`
  mit den möglichen (eigenen) Tabellen stehen.

`src/catalogSync` hat keine eigene Tabelle: Sie füllt die Tabellen von `src/catalog` über dessen Dienste;
den CSV-Abgleich der `rb_*`-Tabellen fährt der Importprozess mit den Anweisungen aus
`src/catalog/csvSwap.ts` in seiner eigenen Transaktion. `src/management` hat ebenfalls keine: Sie zählt
über die Lese-Ports der Besitzer. Beim Umnummerieren eines Sets (`src/sets/renumber.ts`) verschiebt
jeder Besitzer seine Zeilen selbst; die Wunschliste über `sets` meldet sich dafür mit
`atAccountRenumbered` an (`startup/wiring.ts`).

## API-Vertrag

`src/contract/` beschreibt jede Route mit zod. Daraus schreibt `npm run contract`
`docs/openapi-v2.json`, die Typen der Oberfläche (`frontend-types/contract.d.ts`),
die Kotlin-Typen der App, mit der Routenliste `Android-App/tools/contract/app-api.json`
auch ihre Retrofit-Schnittstellen und `shared/app-interface.json`; die CI ist rot, wenn
danach etwas abweicht. Der Vertrag prüft die Eingabe, die Dienste nehmen das geprüfte, typisierte
Ergebnis (`NewManualPart` in `src/contract/manualInput.ts`). Was nicht über HTTP kommt, etwa die Posten des
Wunschlisten-Imports und die Zeilen des CSV-Imports von Teilen und Figuren, parst `parsedInput()` mit
demselben Schema; dateieigen bleiben nur Spaltennamen, Datumsformat und Gross-/Kleinschreibung
(`csvSharedInput` in `src/contract/csvFormat.ts`). Eine Route registriert
sich über ihren Schlüssel (`router.endpoint('GET /api/v2/sets/:setNumber', …)`),
der Router setzt `{ success: true, … }` davor. Unter `/api/v2` ist alles englisch;
Server und App werden zusammen aktualisiert. Neue Pfade englisch im Plural mit
Bindestrich, Pfadparameter `:setNumber`, `:partNumber`, `:figNumber`, `:id` (eigene Formate:
`:tokenId`, `:jobId`), Felder `snake_case`. `npm run contract` prüft die Feldnamen
(`scripts/generate/contract-naming.js`) und bricht bei einem neuen `camelCase`-Feld ab; veraltete
Felder (`outdated()`) gehen durch. Die Ausnahmeliste dort nennt je Feld den Grund und
enthält nur Felder, die die veröffentlichte App (android-v2026.11.30, ihre erzeugten
Kotlin-Typen) als Pflichtfeld dekodiert, liest oder sendet (`loggedIn`, `mustChangePassword`,
`secondFactorRequired`, `emailChanged`, `emailSent`, `waitSeconds`, `firstRealIndex`, `jobId`,
`etaSeconds`, `missingImages`, Eingabe `newPassword`), dazu das gespeicherte `isWarning` der
Importergebnisse und die BrickLink-Zustände `N`/`U`. Ein Eintrag, der im Vertrag nicht mehr
vorkommt, ist ebenfalls ein Fehler. Ebenso bricht `npm run contract` bei einem Feld ohne
Schema ab (`z.unknown()`, `record(…, unknown)`; `scripts/generate/contract-opaque.js`): erlaubt sind nur
die WebAuthn-Optionen und -Antworten, `Diagnose` und die Platzhalterwerte `vars`. Weitere
Abweichungen, die bleiben:
`currency`/`currency_code`, `total_value` neben `value_total`, `parts-list` neben `partslist-pdf`.
Solche Felder markiert `outdated()` als `deprecated`: die Kotlin-Typen tragen dann
`@Deprecated(level = ERROR)` und lesen sie optional, `contract.d.ts` trägt
`@deprecated`, und `scripts/checks/check-deprecated.js` (in `typecheck:frontend`) lässt die
Oberfläche sie nicht lesen. Der Server sendet sie bis API-Version 3 weiter.

### Ablaufplan: Papierkorb-Arten `teil` und `figur`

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

## Zwei PDF-Bibliotheken

`@cantoo/pdf-lib` liest und bearbeitet vorhandene PDFs (Gutschein-Upload: Seiten zählen,
in Einzelseiten teilen, die Vorlage befüllen). `pdfkit` erzeugt die Teileliste und das PDF aus
Anleitungsbildern. Eine allein reicht nicht:

- pdfkit kann keine vorhandenen PDFs öffnen.
- pdf-lib hält das ganze Dokument im Speicher und schreibt es erst mit `save()`; die Teileliste
  einer grossen Sammlung hat Tausende Zeilen mit Bildern und wird deshalb gestreamt
  (`buildPdf` in `src/instructions/pdf/pdfDrawing.ts`).
- pdf-lib kennt keinen Textfluss (Umbruch in einer Spaltenbreite, rechtsbündig, Zeilenvorschub,
  Seitenwechsel). Das müsste die Teileliste selbst nachbauen.

## Deutsche Namen, die bleiben

Der Code ist englisch (CLAUDE.md, „Sprache“). Deutsch bleiben nur Werte, die
gespeichert sind oder von einem älteren Gegenüber gelesen werden; eine Umbenennung
bräche dort etwas:

| Wert | Wo | Warum er bleibt |
|---|---|---|
| `X-Token-Rotation: faellig` | `markRotationDue()` | die veröffentlichte App vergleicht den Wert |
| `/anmeldung-freigeben`, `/email-nicht-ich`, `/uebernahme-abbrechen`, `/konto-sperren` | Mail-Links (`src/mail/mailer.ts`), `public/js/components/mail-link.js` | Links in schon versandten Mails |
| Drosselschlüssel (`login-tag\|konto:…`, `login-bekannt`, `login-freigabe`, `login-freigabe-benutzt`, `konto-sperren-benutzt`, `passwort-bestaetigen`, `faktor-bestaetigen`, `faktor-anmeldung-konto`, `zweiter-faktor-code`, `freigabe-mail`, `profil-vergabe`, `sperr-hinweis`, `bestaetigung-erneut`, `email-vorschau`, `haushalt-pruefen`, `anleitung-neu` …) und HMAC-Kontexte (`anmeldename`, `anmeldeadresse`, `anmeldefreigabe`) | `src/account/credentials/loginLimiter.ts`, `loginCheck.ts`, `changeProfile.ts` | in `rate_limit_attempts` gespeichert (bis 30 Tage); ein neuer Kontext vergässe bekannte Adressen |
| `einrichtung_erledigt` | `global_settings` | gespeicherte Einstellung |
| `erfassung_zeitzone` | `global_settings`, `src/settings/settings.ts` | gespeicherte Einstellung; die SQL-Funktion aus Migration 0124 liest sie |
| `jobs_lebenszeichen`, `altbestand_v2` | `run_state`, `startup/jobsProcess.ts`, `startup/database.ts` | in `run_state` gespeichert |
| Herzschlagdatei `/tmp/brickinventory-jobs.lebt`, CSP-Pfad `/csp-bericht` | `startup/jobsProcess.ts`, `src/http/cspReport.ts` | Ausweichnamen neben `/tmp/brickinventory-jobs.alive` und `/csp-report`: eigene Compose-Dateien prüfen die alte Datei, offene Seiten melden an den alten Pfad; Stichtag in `docs/ops/UPGRADE.md#ausweichnamen` |
| `attestation_widerruf`, Auftragsarten `zweit`, `neu`, `csv`, `ergaenzen` | Auftragszustand, Auftragsdaten | in `jobs`/`run_state` gespeichert |
| AAD-Kontext `gutschein-pdf` | `src/vouchers/voucherFiles.ts` | Teil der Verschlüsselung gespeicherter Gutschein-PDFs |
| `zeit`, `ergebnis` in `run_state.imgqueue_last_run` | `src/images/imageDemandRun.ts`, `src/management/jobMonitor.ts` | in `run_state` gespeichert |
| Kacheltexte `label`, `sub` (`GET /api/v2/admin/jobs`) und `progress.text`, `progress.step` der Aufträge | `src/management/tiles.ts`, `jobMonitor.ts`, Aufträge mit Fortschritt | die veröffentlichte App (android-v2026.11.30) zeigt sie; im Vertrag veraltet, Clients lesen `sub_parts`/`parts` (Codes), fallen mit API-Version 3 |
| Kanal `token_widerrufen` | `src/account/deviceAuth/tokenCache.ts` | beim Update laufen alte und neue Prozesse nebeneinander |
| Sitzungsfelder `angemeldetAm`, `sitzungsVersion` | `establishSession()` | im Sitzungsspeicher |
| Dateinamen der Migrationen | `db/migrations/` | in der Migrationstabelle verbucht |
| Nachlaufschritte `geheimnisse`, `vorschauen`, `katalog`, `anleitungen`, `set_bilder`, `kaufpreise` (Feld `schritt`), Auftragsschlüssel `images:…:nur` | `src/management/startFollowUpRuns.ts`, `src/minifigs/service.ts` | in `jobs` gespeichert |
| `vorschauen_eingepasst`, `preis_job_stand` samt seinen Feldern (`lastRun`, `lastDuration` …) | `src/images/fitPreviews.ts`, `src/finances/priceRun.ts` | in `run_state` gespeichert; `GET /api/v2/admin/job-status` nennt die Felder auf der Leitung `snake_case` |
| Sperrgründe `konto`, `abstand`, `botschutz` der Guthabenabfrage | `src/vouchers/balanceThrottle.ts`, `routes/api/vouchers.ts` | die veröffentlichte App vergleicht `reason` |
| Signierter Text `BrickInventory-Schritt/1` | `src/devices/deviceChallenge.ts` | die App signiert genau diesen Text |
| Papierkorb-Arten `teil`, `figur` | `trash.type`, `src/inventory/repository/trash.ts` | gespeichert, und die veröffentlichte App vergleicht sie; Ablaufplan oben |
| `isWarning` in Importergebnissen | `src/jobQueue/tracking/importJob.ts` | in den Ergebnissen abgeschlossener Importe gespeichert |
| `backup-recipients.txt`, `vars.ANDROID_SIGNIERWEG`, Artefakte `apk-unsigniert`, `signiert-<Tag>` | Betrieb, Release | vom Betreiber angelegt bzw. in `docs/ANDROID-RELEASE.md` beschrieben |

## Oberfläche

`public/` ist eine Seite (`index.html`) mit einem Bündel (dazu die Gastseite einer Freigabe,
`share.html`, mit eigenem kleinem Bündel `js/share.bundle.js` aus `js/share-main.js`; die Ansichten
des Besitzers lädt sie als Teil `js/guest-app.js`, docs/sharing.md): `scripts/build-frontend.js`
(esbuild) baut aus `public/js/main.js` `public/js/app.bundle.js` (ein Erzeugnis, nicht
in git). Ausserhalb des Bündels laufen nur `theme-boot.js`, die Kern-Wörterbücher
`public/locales/<sprache>.js`, `pdfjs-boot.js` und `logviewer.js`.

<a id="woerterbuecher"></a>
**Wörterbücher.** `public/locales/<sprache>.js` (klassisches Skript, `window.I18N_XX`) lädt die
Seite blockierend, nur in der aktiven Sprache. Texte selten geöffneter Teile stehen je Bereich und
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

Auch `public/index.html` und `public/share.html` sind Erzeugnisse: `buildPage()` setzt sie aus
`views/index.html` und `views/share.html` zusammen.
`views/index.html` ist der Rahmen (Kopf, Startgerüst, Leiste, Reihenfolge der Teile); jede
Zeile `<!-- include <ansicht>/<teil>.html -->` steht für eine Vorlage, ein Tab oder ein Dialog
je Datei, im Ordner der Ansicht, die ihn zeigt (`views/gallery/set-detail.html`), Geteiltes in
`views/shell/`. Eine Vorlage, die nichts einbindet, bricht den Build ab.

Die Schicht eines Moduls ist sein Verzeichnis unter `public/js/` (`TIERS` in
`scripts/build-frontend.js`); direkt in `public/js/` stehen nur die Einstiege (`main.js`,
`admin-entry.js`, `setup-entry.js`, `vouchers-entry.js`, `share-main.js`, `guest-app.js`) und die klassischen Skripte.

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
- **Grössenbudget:** `scripts/checks/check-bundle-size.js` (in `npm run lint`) baut in ein
  temporäres Verzeichnis und vergleicht die gzip-Grössen von Seite, Start-JavaScript,
  grösstem Chunk, Gastseite, Stylesheets und grösstem Wörterbuch mit
  `scripts/checks/bundle-budget.json`.
- **Markup:** Tag `html` (maskiert jeden Wert), nur über `setHtml()`/`insertHtml()`
  in die Seite (`biome/ui-markup.grit`). Sichtbarkeit über das `hidden`-Attribut,
  Aussehen über Klassen (`biome/ui-inline-style.grit`); nur Laufzeitwerte (Breite,
  Farbe aus dem Katalog) kommen über `data-width` & Co. (`styles.js`).
- **Texte:** `t()` maskiert eingesetzte Werte, `tRaw()` nicht (für `textContent`).
- **Prüfung:** jsdom-Tests über das echte Bündel (`test/helpers/ui.js`) oder echte
  Module (`moduleWindow()` in `test/helpers/bundle.js`), Chrome-Tests über
  `test/helpers/app-browser.js`.

### Lebenslauf einer Ansicht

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
