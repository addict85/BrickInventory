# Migrationen und Sicherung

*Deutsch · [English](MIGRATIONS.md)*

Wie das Schema sich ändert und was vorher gesichert wird. Für den Ablauf eines
Updates siehe [UPGRADE.md](UPGRADE.de.md), für einen Wechsel der PostgreSQL-Hauptversion
[POSTGRES-18.md](POSTGRES-18.de.md).

## Nur vorwärts

- Eine Migration ist eine Datei `NNNN-name.sql` in `db/migrations/`; sie läuft genau
  einmal, in Namensreihenfolge, in einer Transaktion (`db/migrate.ts`). Ausnahme:
  [Indizes ohne Sperre](#indizes-ohne-sperre).
- Es gibt **keine Rückwärts-Migrationen**. Ein Fehler wird mit einer neuen,
  höheren Migration behoben. Grund: Ein `down` müsste Daten zurückformen, die
  inzwischen geschrieben wurden; ungetestet ist es gefährlicher als kein Weg zurück.
- Eine eingespielte Migration wird nie mehr geändert. `schema_migrations` hält
  je Datei eine Prüfsumme (Spalte `checksum`, in älteren Installationen `pruefsumme`: `db/migrate.ts` benennt sie beim ersten Lauf um); weicht die Datei ab, bricht der Start ab.
- Nur die Migrationsrolle darf das Schema ändern: Der Dienst `migration`
  (`startup/migrate.ts`) spielt die Migrationen ein und endet; `app` und `jobs`
  warten auf ihn und laufen mit einer Rolle ohne Schemarechte.

<a id="nummern"></a>
## Nummern

- Die Nummer ist vierstellig und bestimmt die Reihenfolge; der Name dahinter ist englisch
  (ältere Dateien behalten ihren deutschen Namen, er steht in `schema_migrations`).
- **Lücken sind erlaubt und bleiben.** Eine Nummer wird nie zweimal vergeben, auch nicht
  die einer verworfenen oder umbenannten Migration: Eine Datenbank, die sie schon eingespielt
  hat, würde eine neue Datei gleicher Nummer sonst für dieselbe halten oder als verändert
  ablehnen. Bestehende Lücken (etwa 0128–0134) sind solche Fälle
  oder Platz für parallele Zweige.
- **Parallele Zweige** nehmen eine Nummer mit Abstand über der höchsten auf `main`. Wer zuletzt
  zusammenführt, prüft, dass seine Nummer über der höchsten eingespielten liegt, und nummeriert
  sonst *vor* dem Merge um — nie nach einer Veröffentlichung.
- Eine Nummer unter der höchsten bereits veröffentlichten wäre auf grossen Installationen nie
  gelaufen: `db/migrate.ts` spielt zwar jede fehlende Datei ein, aber eine nachträglich
  eingeschobene Migration ändert ein Schema, auf das jüngere schon gebaut haben.

<a id="je-fassung"></a>
## Je Fassung gebündelt

Jedes Image von `main` ist veröffentlicht (`latest`); eine Migration auf `main` gilt deshalb als
eingespielt und wird nicht mehr zusammengelegt. Gebündelt wird vorher und danach:

- **Im Zweig:** Ein Pull-Request bringt je Thema höchstens eine Migration (dazu höchstens eine
  Datei für [Indizes ohne Sperre](#indizes-ohne-sperre)). Was im Zweig mehrmals am selben Objekt
  dreht (anlegen, umbenennen, wieder löschen), wird vor dem Merge zu einer Datei.
- **Je Fassung:** Die Migrationen zwischen zwei Fassungen bilden einen Block. Der Eintrag der
  Fassung in [UPGRADE.md](UPGRADE.de.md#brechende-schritte-je-fassung) und im CHANGELOG nennt die
  Nummern (etwa „Migrationen 0250–0256“), die langsamen darunter (grosse Tabellen, Indizes) und ob
  eine davon von Hand etwas verlangt.
- **Kein Rückbau zwischen Fassungen:** Eine Spalte, die eine Fassung entfernt, ist schon in der
  vorigen ungenutzt; das Entfernen selbst kommt frühestens mit der nächsten Fassung, damit ein
  Web-Prozess der alten Fassung während des Updates weiterläuft.

<a id="indizes-ohne-sperre"></a>
## Indizes ohne Sperre

`CREATE INDEX` sperrt Schreibzugriffe auf die Tabelle, bis der Index steht; auf einer grossen
Tabelle (Teile, Preisverlauf, Protokoll) sind das Minuten, in denen Anfragen hängen. Ein neuer
Index auf eine bestehende Tabelle mit Daten entsteht deshalb in einer **eigenen Datei**, deren
erste Zeile lautet:

```sql
-- migrate: without-transaction
CREATE INDEX CONCURRENTLY IF NOT EXISTS parts_by_storage ON parts (user_id, storage_id);
```

- `db/migrate.ts` führt eine solche Datei ohne Transaktion aus, Anweisung für Anweisung, mit
  denselben Fristen wie sonst, und verbucht sie erst danach.
- Sie enthält **nur** `CREATE [UNIQUE] INDEX CONCURRENTLY IF NOT EXISTS`, `DROP INDEX
  CONCURRENTLY IF EXISTS` und `REINDEX … CONCURRENTLY`; alles andere lehnt der Start ab. So
  lässt sich jede Anweisung wiederholen, wenn der Lauf zwischen zweien abbricht.
- Ein abgebrochener Bau hinterlässt einen ungültigen Index, den `IF NOT EXISTS` sonst für immer
  behielte: Der Läufer entfernt ihn vor dem nächsten Versuch und baut neu.
- `CONCURRENTLY` in einer gewöhnlichen Datei bricht mit dem Hinweis auf diese Zeile ab.
- Ein Index auf eine **neue** Tabelle (im selben Zug angelegt) braucht das nicht und bleibt in
  der gewöhnlichen Datei.

Geprüft: `test/db/migration-without-transaction-db.test.js`.

## Alte Migrationen abschneiden (einmal im Jahr)

Neue Installationen laden `db/base.sql` (ein Abbild der ersten N Migrationen) und
spielen nur die jüngeren ein; bestehende brauchen nur die Dateien ab ihrem Stand.
Ältere Dateien liegen also nur noch für sehr alte Datenbanken im Baum. Regel:

1. **Stichtag:** Mit der ersten Fassung im Januar rückt `MINIMUM_VERSION` in
   `db/schemaStart.ts` auf die jüngste Migration einer Fassung, die mindestens
   zwölf Monate alt ist. Eine ältere Datenbank startet dann nicht und nennt den
   Zwischenschritt (`checkMinimumVersion`).
2. **Abbild:** `db/base.sql` muss den Stichtag enthalten. Neu erzeugen mit
   `npm run build && npm run schema:snapshot` (mit dem `pg_dump` der Version, die
   im Kopf steht; `schema-base-db` vergleicht nur mit derselben). `pg_dump`
   nimmt keine Rechte mit (`--no-privileges`): Alle Rechte an die Rollen aus
   `postgres/app-role.sh` (Laufzeit-, System-, Web-System- und Leserolle) vergibt
   deshalb das Skript selbst, bei jedem Lauf vor und nach den Migrationen
   (Dienste `db-roles` und `db-grants`). Das gilt seit dem Abbild bis 0147.
   **Neue Rechte an diese Rollen gehören nach `postgres/app-role.sql`, nicht in eine
   Migration** (das Shell-Skript liest nur die Passwörter und ruft es auf) — etwa eine
   neue Tabelle für die Web-Systemrolle als Zeile in `web_tables`, eine neue Geheimspalte in die Liste, die die Laufzeitrolle in
   `users` nicht liest. Eine Migration, die solche Rechte vergibt, hält das
   Skript beim nächsten Lauf nicht fest. `base-grants-db` vergleicht eine
   Datenbank aus dem Abbild mit einer, die die Migrationen einzeln
   durchlaufen hat, ab `test/fixtures/base-until-0112.sql`. Rückt der Stichtag
   über 0112 hinaus, ersetzt das bisherige `db/base.sql` diese Datei, bevor das
   neue erzeugt wird.
3. **Abschneiden:** Dateien vor `MINIMUM_VERSION` mit `git rm` entfernen und ihre
   Prüfsummen in `db/foldedMigrations.ts` eintragen. `db/migrate.ts` vergleicht
   eingetragene Migrationen ohne Datei mit dieser Liste statt mit der Datei; eine
   jüngere unbekannte stoppt den Start (älteres Image auf neuerem Schema). Zuletzt
   abgeschnitten: 0001–0049 (Stichtag 0050, Fassung 1.0.0).
4. **UPGRADE.md:** ein Eintrag unter „Brechende Schritte“ mit dem Stichtag und
   der Fassung für den Zwischenschritt.
5. **Ausweichnamen:** Ist der Tag aus `LEGACY_NAMES_END`
   (`src/infra/configEnvironment.ts`) erreicht, fallen im selben Zug die
   Ausweichwege der Liste in [UPGRADE.md](UPGRADE.de.md#ausweichnamen); `db/migrate.ts`
   lehnt eine Datenbank, die jünger als der Code ist, weiterhin ab
   (`refuseNewerSchema`), eine abgeschnittene ältere nicht.

`test/db/schema-base-db.test.js` hält die Regel: Fehlen dürfen nur Dateien vor dem
Stichtag, und das Abbild muss ihn enthalten.

## Zwei Schema-Abbilder

Die beiden Abbilder entstehen mit einem Befehl aus einer frisch aufgebauten Datenbank
(`npm run build && npm run schema:snapshot`, `scripts/generate/schema-snapshot.js`) und
werden nie von Hand bearbeitet:

| Datei | Wozu | Woraus | Geprüft durch |
|---|---|---|---|
| `db/base.sql` | wird geladen: eine leere Datenbank bekommt daraus ihr Schema bis zum Stichtag, danach laufen nur jüngere Migrationen | `pg_dump` (Schema und Startzeilen, ohne Rechte) | `schema-base-db` (Text gleich der Ausgabe, lückenlose Folge, Stichtag enthalten), `base-grants-db` (gleiche Rechte, Policies und Startzeilen wie eine Datenbank, die die Migrationen einzeln durchlief) |
| `db/schema-snapshot.sql` | wird nur gelesen: das ganze Schema nach allen Migrationen an einer Stelle, für Durchsicht und Diff | Katalogabfragen (`schemaText`), unabhängig von der `pg_dump`-Version | `schema-fresh-db` („shows the schema that results“) |
| `db/foldedMigrations.ts` | wird nur geprüft: Prüfsummen der vor dem Stichtag entfernten Migrationen, damit `checkApplied` eine veränderte Geschichte weiter erkennt | beim Abschneiden von Hand eingetragen | `migration-checksum-db` |

Eine neue Migration ändert also `schema-snapshot.sql` (sonst ist `schema-fresh-db`
rot), aber nicht `base.sql`: das rückt nur beim jährlichen Abschneiden nach.

Der Textvergleich von `base.sql` läuft nur mit dem `pg_dump` derselben
Hauptversion, die im Kopf der Datei steht, weil `pg_dump` je Hauptversion anders
schreibt; sonst überspringt `schema-base-db` ihn mit Grund. `base.sql` wird mit
`pg_dump` 18 geschrieben, der Version der CI (`.github/scripts/pg-client.sh`).
Dort ist `REQUIRE_BASE_TEXT=1` gesetzt: Hebt die CI die Hauptversion, ist der
Vergleich rot, bis `base.sql` mit der neuen Version erzeugt ist. Lokal mit
Version 16 wird er übersprungen; geladen wird `base.sql` dort trotzdem
(`schema-snapshot.js` lässt das `SET transaction_timeout` aus `pg_dump` 17+ weg).

Ohne lokales `pg_dump` 18 geht das Erzeugen mit dem Image der CI, ohne
etwas am Host zu installieren:

```sh
docker run -d --name pg18 --network host -e POSTGRES_USER=tester \
  -e POSTGRES_PASSWORD=tester -e POSTGRES_DB=cattest -e PGPORT=5433 \
  postgres:18-alpine@sha256:<Digest aus .github/workflows/web-ci.yml>
mkdir -p /tmp/pg18bin && printf '#!/bin/sh\nexec docker exec -i pg18 pg_dump "$@"\n' \
  > /tmp/pg18bin/pg_dump && chmod +x /tmp/pg18bin/pg_dump
npm run build && PATH=/tmp/pg18bin:$PATH \
  DATABASE_URL=postgres://tester:tester@127.0.0.1:5433/cattest npm run schema:snapshot
docker rm -f pg18
```

## Sicherung vor jeder Migration (automatisch)

Bevor offene Migrationen laufen, kopiert `db/migrate.ts` (`secureUserData`) alle
Tabellen mit Nutzerdaten in ein Schema `pre_migration_<Zeitstempel>` (ältere: `vor_migration_…`) derselben
Datenbank — im selben Lauf, ohne Zutun. Die drei jüngsten Kopien bleiben, ältere
entfernt der Dienst `migration`. Scheitert die Kopie, läuft keine Migration.

Die Kopien sind ein Rückweg für **Daten** (eine Migration hat Zeilen falsch
umgeformt), keine Sicherung der Installation: Sie liegen in derselben Datenbank
und gehen mit ihr verloren. Sie haben Zeilenschutz ohne Policy, nur die
Systemrolle und die Eigentümerin lesen sie.

## Sicherung der Installation (`scripts/ops/backup.sh`)

`scripts/ops/backup.sh` schreibt einen `pg_dump` und `data/` verschlüsselt nach
`./backups/`. Vor einem Update von Hand oder per Cron (Beispiel im Kopf des
Skripts); `scripts/ops/restore.sh` spielt ihn zurück. Das Skript läuft auf dem
Host gegen den Dienst `postgres` (`docker compose exec`): Das App-Image enthält
kein `pg_dump`, und ein Schlüssel für die Verschlüsselung gehört nicht in den
Container. Deshalb ruft der Einstiegspunkt es nicht selbst auf; die automatische
Sicherung vor Migrationen ist die Kopie oben.

## Geprüft

- `test/db/migration-backup-db.test.js`: Kopie vor offenen Migrationen, Frist bei
  gehaltenen Sperren, nur drei Kopien bleiben.
- `test/ops/backup-restore-db.test.js`: Dump mit den Optionen von `backup.sh`, in eine
  geleerte Datenbank zurückgespielt; jede Tabelle hat danach dieselbe Zeilenzahl
  (ausser Sitzungen, Zählern und Protokoll, die bewusst leer zurückkommen). Die
  Web-CI führt diesen Test als eigenen Schritt „Sicherung und Wiederherstellung“ aus.
