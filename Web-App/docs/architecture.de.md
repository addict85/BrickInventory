# Architektur der Web-App

*Deutsch · [English](architecture.md)*

Wo was hingehört. Die Regeln selbst prüfen Werkzeuge, nicht diese Seite: Schichten und Importe
dependency-cruiser (`npm run deps`, Rangfolge in `scripts/checks/layers.js`), Verbote im Code Biome
(`biome/*.grit`), Typen `tsc` (streng). Alle eigenen Regeln mit Werkzeug und Gegenprobe:
[`checks.md`](checks.de.md). Wer zum ersten Mal etwas ändert: [`first-change.md`](first-change.de.md).
Die Oberfläche: [`frontend.md`](frontend.de.md). Entscheide mit Begründung: [`adr/`](adr/).

## Prozesse

Ein Image, drei Rollen (`ROLE`): `web` (HTTP: Oberfläche, `/api/v2`, Bild-Proxy, `/metrics`), `jobs`
(Tabelle `jobs`, Zeitpläne) und `both` (nur Entwicklung; im Betrieb nur mit
`ROLE_COMBINED_CONFIRMED=1`). Prozesse sprechen über PostgreSQL (Tabellen, `LISTEN/NOTIFY` in
`db/pgNotify.ts`) oder Advisory Locks, nie über Speicher; mehrere Web-Prozesse auf einer Datenbank sind
vorgesehen (was sie teilen und was je Prozess bleibt: [UPGRADE.md](ops/UPGRADE.de.md#mehrere-web-prozesse)).
Bewusst prozessweiter Zustand nennt seinen Grund in `REASONS` (`src/infra/processWide.ts`).

## Schichten

```
server.ts       startet nur: Konfiguration, Datenbank, Jobs, Metriken, Herunterfahren
startup/        baut ein: app.ts (buildApp, ROUTERS), wiring.ts (buildServices)
routes/         HTTP: Eingabe über den Vertrag, Dienst rufen, antworten
jobs/           Auftrags-Worker, keine Fachlogik
src/<bereich>/  Dienste (Fachlogik), repository/ (SQL), http/ (HTTP-Seite des Bereichs)
db/, clients/   Datenbank und Aussenwelt
src/http/       HTTP-Hülle: Fehlerantwort, Upload, Drossel, Vertragsrouter
src/contract/   API-Vertrag (zod) und die Wertformate, die er mit den Bereichen teilt
src/infra/      Technik ohne Fachwissen: Fehler, Konfiguration, Protokoll, Abruf, Uhr
src/i18n/       unterste Stufe: Fehler-, Mail- und PDF-Texte, nur Daten
```

- Ein Bereich importiert nur Bereiche tieferer Stufen (`LEVELS`), andere nur über ihre `index.ts`.
  `src/infra` kennt keinen Bereich.
- Routen sind Fabriken (`buildXRouter(d)`), rufen Dienste nur über `d`, fangen nichts
  (`biome/thin-routes.grit`) und fassen keine Dateien an. Entscheidungen trifft der Dienst.
- Zeit kommt über `k.clock` (`biome/clock.grit`), Konfiguration über `k.config`; `config()` liest
  nur der Start (`biome/config-at-start.grit`). Abrufe nach draussen nur über `src/infra/fetch.ts`.

## Vorlage eines Bereichs

```
index.ts        öffentliche Seite: andere importieren nur sie (dazu http/index.ts)
area.ts         Fabrik createX (buildArea): bindet die Dienste an den Kontext
context.ts      Abhängigkeiten und gebundene Repositories (k)
<name>.ts       Dienste; ein Dienst nimmt den Kontext k als ersten Parameter
repository/     SQL über die eigenen Tabellen, eine Datei je Tabellengruppe
readPort.ts     SQL-Bausteine über eigene Tabellen für höhere Bereiche (optional)
readContract.ts / readModel.ts   was dieser Bereich von höheren liest (optional)
http/           Express-Seite des Bereichs (optional)
jobs.ts         die Auftragsarten des Bereichs (optional)
```

`startup/wiring.ts` baut alle Bereiche in `buildServices`; Server und Tests rufen dieselbe
Funktion. Sie reicht einem Bereich jeden vorher gebauten Dienst; welche davon und welche Gruppen der
Konfiguration (`src/infra/config.ts`) er benutzen darf, sagt sein Typ `Dependencies` in `context.ts`, und
nur dort. Ein grosser Bereich bildet Teilbereiche mit eigener `index.ts`, die Kontext und
Repositories teilen; Vorbild ist `src/account/` (`ACCOUNT_LAYERS` in `layers.js`: `credentials`,
`session`, `deviceAuth`, `accesses`, `accounts`, `login`, `registration`, `admin` über dem Kern im
Wurzelordner). Eine Fassade bleibt schmal: `scripts/checks/check-facade-width.js` lässt ohne Ausnahme
höchstens 45 Dienste je `area.ts` zu; die Grenze lässt Luft, damit ein Teilbereich aus einer Aufgabe
entsteht und nicht aus einer Zahl. Ein breiterer Bereich teilt eine Aufgabe in `<bereich>/<teil>/`
ab (`SUB_AREAS` in `layers.js`): eigene `area.ts` mit dem `access` und den Abhängigkeiten der Wurzel,
eigener Schlüssel in `Services`. Regeln: `sub-area-only-via-index`, `sub-area-to-sibling-via-index`,
`area-root-below-sub-areas`, `sub-area-not-to-assembly`. Heute: `jobQueue` (`jobTracking`, `jobState`,
`jobAdmin`), `catalog` (`bricklink`, `catalogPieces`), `sets` (`setCsvImport`, `setPrices`),
`inventory` (`storageLocations`, `inventoryTrash`), `finances` (`priceAlerts`), `shares`
(`guestViews`), `images` (`imageMisses`), `management` (`instanceSetup`). Ein Teilordner ohne eigene
Fassade (`sets/instructions`) liefert sein Modul über die `index.ts`, die Wurzel bindet es.

Eine Fassade mit nur einem oder zwei Aufrufern gehört zu ihrer Wurzel, ausser sie ist eine eigene
Aufgabe (`instanceSetup`, `setCsvImport`, `setPrices`, `imageMisses`, `jobAdmin`); `idempotency` ist ein eigener Bereich mit eigenen Tabellen.

Gebunden werden Dienste mit `bindAll(k, modul, [namen])` (`src/infra/area.ts`), ohne Namen alle
Exporte eines reinen Dienstmoduls; `bound(k)(f)` nur für generische Funktionen, deren Typparameter
ein abgebildeter Typ verlöre.

## Datenzugriff

- **SQL** steht nur in `src/<bereich>/repository*`, `readPort.ts` und `db/`
  (`biome/sql-in-repositories.grit`).
- **Mehrstufiges Schreiben** ist ein Dienst mit `k.transact(async t => …)`; der Rumpf schreibt nur
  über `t` (`biome/transaction-body.grit`), verschachtelt wird ein Savepoint. Eine Abfrage am
  ungebundenen Zugang mitten in einer Transaktion wirft `UnboundQuery`.
- **Besitzer:** Jede Tabelle gehört einem Bereich (`scripts/checks/table-owners.js`); nur er schreibt
  hinein, `check-table-owners.js` meldet fremde Schreib- und Lesezugriffe. Wer fremde Daten liest:

| Leser | braucht | Weg |
|---|---|---|
| über dem Besitzer | Zeilen oder eine Antwort | Dienst des Besitzers (`k.<bereich>.…`) |
| über dem Besitzer | die Tabelle in der eigenen Abfrage | Lese-Port `src/<besitzer>/readPort.ts` |
| unter dem Besitzer | die Tabelle in der eigenen Abfrage | `readContract.ts`, `wiring.ts` reicht die Ports hinein |
| unter dem Besitzer | nur fertige Zeilen | Lesemodell `readModel.ts`, umgesetzt beim Besitzer |

  Der Dienst ist der Normalfall. Warum `src/inventory` die Bestandstabellen besitzt:
  [ADR 0002](adr/0002-inventory-owns-stock-tables.de.md).
- **Schema:** Die Wahrheit sind die Migrationen (`db/migrations/`, Regeln und Nummern in
  [`ops/MIGRATIONS.md`](ops/MIGRATIONS.de.md)). Die übrigen Quellen haben je eine Aufgabe; keine ersetzt
  eine andere:

  | Datei | Rolle | entsteht |
  |---|---|---|
  | `db/base.sql` | wird in eine leere Datenbank geladen: Schema bis zum Stichtag, danach laufen nur jüngere Migrationen. Eingefroren bis zum jährlichen Abschneiden, zeigt also ältere Namen, die jüngere Migrationen umbenennen | `npm run schema:snapshot` (`pg_dump` 18) |
  | `db/schema-snapshot.sql` | nur zum Lesen: das ganze Schema nach allen Migrationen, für Durchsicht und Diff | `npm run schema:snapshot` |
  | `db/foldedMigrations.ts` | Prüfsummen der abgeschnittenen Migrationen: eine alte Datenbank mit veränderter Geschichte stoppt weiter | von Hand beim Abschneiden |
  | `db/rows.ts` | Zeilentypen je Tabelle für TypeScript | `npm run schema:rows` |

  `NUMERIC` kommt als `number`, Zählungen mit `::int`.
- **Abgeleitete Stände:** Was über eine ganze Sammlung teuer ist, hält der Bereich als Tabelle samt
  dem Stand, aus dem sie gebaut wurde: die Teilezusammenfassung (`parts_summary`, ein Job je Konto)
  und die Setbewertung je Betrachter und Sicht (`set_valuation`, Migration 0212; die Galerie sortiert
  und blättert darüber in SQL, `/pnl` und die Finanzübersicht lesen sie). Zähler, die Trigger bei
  jeder Änderung erhöhen (`parts_version_user`, `valuation_version_user`), und für Preise und Kurse die
  vermerkten Änderungen der eigenen Sets (`list_changes_global`, `heldSetsChanges()`) sagen, ob der Stand noch
  gilt; ein veralteter wird neu berechnet, nie ausgeliefert. Der Preis eines Sets, das die Sicht nicht besitzt,
  ändert für sie nichts. Das Speichern der Bewertung ist Nebensache: in einer lesenden Transaktion
  ein Savepoint, sonst eine eigene kurze Transaktion; misslingt es, antwortet die Anfrage aus der
  eigenen Rechnung.
- **Preisverlauf:** eine Zeile je Artikel, Zustand, Währung, Preisdienst und UTC-Tag (der eindeutige Index
  `idx_*_price_history_source_day` bedient jede Abfrage). Gelesen werden Preise über `currentPrices()`
  (`src/finances/readPort.ts`), das nur die Zeilen des gewählten Dienstes übrig lässt; ein Verlauf über die Zeit (Dialoge, Wertkurve) liest beide Dienste
  und geht darum nach einem Wechsel weiter, während Gewinn und Tagesänderung innerhalb eines Dienstes vergleichen; BrickLink antwortet je Artikel,
  Brick Owl aus seiner Tagesdatei in `bo_prices` (`src/finances/brickowlSync.ts`). Beide stehen hinter einer Schnittstelle, `src/finances/priceSource/source.ts`; nur `src/finances/priceService.ts` weiss, welche Dienste es gibt und welcher gewählt ist. Die tägliche Bereinigung (`src/finances/priceHistory.ts`) dünnt
  alles, was älter als 90 Tage ist, auf einen Preis pro Woche aus. Der letzte Preis eines Monats und der erste eines
  Artikels bleiben immer: Den einen liest die Wertkurve, am anderen misst sich ein Artikel ohne Kaufpreis. Was eine
  Kurve von jedem Verlauf braucht (erster Preis, letzter Preis je Monat, die letzten 35 Tage), steht in `price_curves`
  bereit, eine Zeile je Artikel und Dienst; Trigger auf den Verläufen halten es nach (Migration 0314), kein Code schreibt es.
- **Einstellungen:** `src/settings/registry.ts` hält je Schlüssel Bereich, Vorgabe und Regel; Leser
  nehmen `settings.globalSetting(key)` statt eigener Vorgaben.

## Fehler

- Eine Absage ist ein `DomainError` mit `ErrorKind` (`failDomain()`, `notFound()`). Den Status wählt
  nur `src/http/errorKind.ts`, die Antwort schreibt nur `errorResponse` (mit `request_id`).
  Dienste geben keine Absage als Ergebnis zurück.
- Lesepfade mit Teilen, die ausfallen dürfen, nehmen `attempt()` oder `Degradations` und nennen
  sie in `degraded`.
- `logAndContinue('kennwort')` nur für Nebenwirkungen ohne Folgen fürs Ergebnis; stumme Fänge
  verbietet `biome/silent-catch.grit`. Signale sind Fehlerklassen, keine Zeichenketten.
- Jede Protokollzeile ist JSON mit der Kennung der Anfrage (`X-Request-Id`); Metriken zählen je
  Routenmuster des Vertrags.

## Zeilenschutz (RLS)

Der Zeilenschutz fängt einen vergessenen Filter auf `user_id`. „Wer fragt“ steht an einer Stelle,
im Aufrufrahmen (`src/infra/accountContext.ts`, der einzige `AsyncLocalStorage`): Die Anfrage setzt
ihn, ein Auftrag ebenso (`runAsJobAccount`), Arbeit über Konten betritt den Systemrahmen
(`inSystemContext`). Daraus weist `db/transaction.ts` je Transaktion das Konto nach: eine Anfrage
mit dem Klartext ihrer Sitzung oder ihres Tokens (`prove_account`), ein Auftrag mit
`assert_account`, das nur die Jobs-Rolle darf. Eingeschleustes SQL wählt so kein anderes Konto.

- In Tabellen mit Kontodaten sieht die Laufzeitrolle nur Zeilen des nachgewiesenen Kontos und
  seiner direkten Unterkonten; Zugangsdaten nur das Konto selbst. Tabellen mit Policies erzwingen
  den Schutz auch für ihre Eigentümerin (`FORCE`).
- Der Gast einer Freigabe weist seine Gastsitzung nach (`prove_share`); nur `share_read` und die
  maskierenden Views in `guest_read` öffnen dann Zeilen des Besitzers ([`sharing.md`](sharing.de.md)).
- Ohne Zeilenschutz (`users`, `global_settings`, Kataloge, Zwischenspeicher) schützen der Filter im
  Repository und die Rechte der Rolle (`postgres/app-role.sh`). Die Systemrollen prüfen die
  Berechtigung selbst. Mehr: [`docs/SECURITY-DESIGN.md`](../../docs/SECURITY-DESIGN.md).

## API-Vertrag

`src/contract/` beschreibt jede Route mit zod. `npm run contract` schreibt daraus
`docs/openapi-v2.json`, `frontend-types/contract.d.ts`, die Kotlin-Typen und Retrofit-Schnittstellen
der App und `shared/app-interface.json`; die CI ist rot, wenn danach etwas abweicht. Eine Route
registriert sich über ihren Schlüssel (`router.endpoint('GET /api/v2/sets/:setNumber', …)`), der
Vertrag prüft die Eingabe, der Dienst nimmt das typisierte Ergebnis. Neue Pfade englisch im Plural
mit Bindestrich, Felder `snake_case`; Ausnahmen für veröffentlichte Clients:
[ADR 0006](adr/0006-wire-names-outside-the-rule.de.md).

## Entscheide (ADR)

| ADR | Thema |
|---|---|
| [0001](adr/0001-frontend-stays-javascript.de.md) | Die Oberfläche bleibt JavaScript mit JSDoc-Typen |
| [0002](adr/0002-inventory-owns-stock-tables.de.md) | `src/inventory` besitzt die Bestandstabellen |
| [0003](adr/0003-two-pdf-libraries.de.md) | Zwei PDF-Bibliotheken |
| [0004](adr/0004-german-names-that-stay.de.md) | Deutsche Namen, die bleiben (gespeicherte Werte) |
| [0005](adr/0005-trash-kinds-english.de.md) | Papierkorb-Arten `teil`/`figur` werden englisch |
| [0006](adr/0006-wire-names-outside-the-rule.de.md) | Leitungsfelder ausserhalb der Namensregel |
| [0007](adr/0007-row-security-with-account-proof.de.md) | Zeilenschutz mit Kontonachweis, eine Verbindung je Anfrage |
| [0008](adr/0008-own-job-queue.de.md) | Eigene Auftragswarteschlange in PostgreSQL |
| [0009](adr/0009-frontend-without-framework.de.md) | Oberfläche ohne Framework |
| [0010](adr/0010-web-processes.de.md) | Ein Image, getrennte Rollen, mehrere Web-Prozesse möglich |
| [0011](adr/0011-request-signing.de.md) | Gerätegebundene Tokens mit signierten Anfragen |
| [0012](adr/0012-contract-first-api.de.md) | Vertrag zuerst: Zod, OpenAPI, Kotlin |
| [0013](adr/0013-conditional-sync-and-outbox.de.md) | Bedingte Listen und gebündelte Outbox |

Ein neuer Entscheid bekommt die nächste Nummer, sagt Stand, Entscheid und Gründe und wird hier
eingetragen. Die Geschichte einer Stelle gehört in die Commit-Nachricht (docs/CONTRIBUTING-RULES.md).
