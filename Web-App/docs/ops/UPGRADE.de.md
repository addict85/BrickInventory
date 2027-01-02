# Upgrade-Hinweise

*Deutsch · [English](UPGRADE.md)*

Diese Seite sagt, wie eine Installation heute aussehen muss, was der Server beim
Start prüft und welche Schritte ein Update von Hand braucht. Wie man neu
installiert, steht in `README.md` („Docker“).

Die frühere Fassung dieser Seite führte jede Änderung seit Abschnitt 13 mit
ihrer Herleitung auf (83 Abschnitte, 2 759 Zeilen). Sie steht vollständig in
git: `git show 83d65e5d:Web-App/docs/ops/UPGRADE.md`; ältere Stände mit
`git log -p -- Web-App/UPGRADE.md Web-App/docs/ops/UPGRADE.md`.

## Update

`compose.yaml` und die Skripte kommen aus dem Repository, die Programme aus den Images. Beides muss aus
derselben Fassung stammen:

```bash
sh scripts/ops/backup.sh           # zuerst eine Sicherung
git fetch --depth 1 origin tag vX.Y.Z && git checkout vX.Y.Z   # die Fassung; .env, secrets/ und data/ bleiben
sh scripts/ops/check-image.sh      # prüft die Signatur, trägt BRICK_IMAGE als Digest ein, zieht
docker compose up -d           # db-roles, migration, db-grants, dann app und jobs
```

**Server und Android-App immer zusammen aktualisieren**: Die App spricht nur
`/api/v2` in der Fassung desselben Stands. Zuerst den Server, dann gleich die
App.

Wer `BRICK_TAG` in `.env` setzt, trägt dieselbe Nummer ein (ohne `v`); die Vorgabe `latest` ist die neuste Fassung.
Weigert sich `git checkout` wegen geänderter Dateien, gehören die Änderungen in `.env` oder `compose.override.yaml`;
`git checkout -- <datei>` nimmt sie zurück.

Unterstützt wird ein Update von jeder Datenbank ab Migration 0050. Älteres
siehe [Stichtag 0050](#stichtag-0050).

## Sollzustand einer Docker-Installation

| Was | Wo | Abschnitt |
| --- | --- | --- |
| App-Image als signaturgeprüfter Digest; PostgreSQL ist das offizielle `postgres:18-alpine` | `.env`: `BRICK_IMAGE`; `compose.yaml` | [Images](#image-digest) |
| Passwörter als Docker-Secrets | `./secrets/` (700, Dateien 444) | [Geheimnisse](#geheimnisse) |
| Datenschlüssel ausserhalb von `data/` | Secret `./secrets/data_key` (neue Installationen); ältere behalten `./keys/data-key`, genannt in `DATA_KEY_SECRET_FILE` | [Datenschlüssel](#datenschluessel-ort) |
| Sechs Datenbankrollen: Migration, Laufzeit, Jobs, System-Jobs, Web-System und System (bleibt, kein Dienst bekommt sie); auf Wunsch eine Leserolle | `postgres/app-role.sql` im App-Image (Dienste `db-roles`, `db-grants`) | [Rollen](#eigene-datenbankrolle) |
| Migrationen nur über den Dienst `migration` | `compose.yaml` | [Migrationsrolle](#migrationsrolle) |
| HTTPS durch den eigenen Reverse-Proxy an der festen Adresse `PROXY_IP` | `.env` | [Proxy](#vorgelagerter-proxy), [Zertifikat](#ca-einrichten) |
| `APP_BASE_URL` gesetzt | `.env` | [Startprüfungen](#startpruefungen) |
| Sicherungen verschlüsselt an einen age-Empfänger | `./backup-recipients.txt` | [Sicherung](#backup-empfaenger) |

Ohne Docker (`npm start` mit eigener Datenbank) gilt dasselbe sinngemäss:
`postgres/app-role.sh` als Superuser mit den Passwörtern der Rollen
ausführen, Migrationen mit `node dist/startup/migrate.js` als Migrationsrolle,
danach `postgres/app-role.sh` noch einmal ([Rechte nach den Migrationen](#rechte-nach-migration)),
den Webprozess (`ROLE=web`) als `brickinventory_app`, den Jobs-Prozess
(`ROLE=jobs`, auch `ROLE=beides`) als `brickinventory_jobs`
([Jobs-Rolle](#jobsrolle)), jeweils mit `PGSYSTEM_USER`/`PGSYSTEM_PASSWORD`
und `PGSYSTEM_WEB_USER`/`PGSYSTEM_WEB_PASSWORD`.

<a id="startpruefungen"></a>
## Was der Server beim Start prüft

Im Betrieb (jede Umgebung ausser `NODE_ENV=development` oder `test`, also auch
ohne `NODE_ENV`) verweigert der Server den Start und nennt den Grund im
Protokoll, wenn:

- `SESSION_SECRET` fehlt, noch den Beispielwert trägt oder kürzer als 32 Zeichen ist;
- die Datenbank das Beispielpasswort `brickinventory_secret` benutzt;
- `TRUST_PROXY` ein Netz über 8 Adressen nennt (mit `PROXY_NETWORK_CONFIRMED=1`
  bis `/16` bzw. `/64`);
- `APP_BASE_URL` fehlt (bewusst ohne: `APP_BASE_URL_MISSING_OK=1`);
- ein Prozess Anfragen und Hintergrundarbeit zugleich übernähme (`ROLE=both`,
  auch ohne `ROLE`) und `ROLE_COMBINED_CONFIRMED=1` fehlt ([Rollen](#rolle-getrennt));
- `MAIL_CONSOLE_WITH_TOKEN=1` gesetzt ist;
- die App als Datenbank-Superuser verbindet oder die Laufzeitrolle den
  Zeilenschutz umgeht (Eigentümerin der Tabellen oder `BYPASSRLS`) — siehe
  [Superuser-Ausnahme](#superuser-ausnahme);
- die Systemrolle dem Zeilenschutz unterliegt ([Systemrolle](#systemrolle));
- `set_config('app.account', …)` der Laufzeitrolle noch ein Konto öffnet
  (Migration 0150 fehlt), ein Prozess mit Aufträgen (`ROLE=jobs` oder
  `beides`) nicht als Jobs-Rolle verbindet oder der reine Webprozess
  (`ROLE=web`) `assert_account` ausführen darf ([Jobs-Rolle](#jobsrolle));
  die letzte Prüfung lässt `DB_ALLOW_WEB_ACCOUNT_ASSERT=1` mit Warnung durch;
- die Datenbank älter als Migration 0050 ist ([Stichtag](#stichtag-0050)),
  Migrationen offen sind, die nur der Dienst `migration` einspielen darf, oder
  sie schon eine Migration trägt, die dieses Image nicht kennt
  ([Zurück auf eine ältere Fassung](#zurueck-auf-eine-aeltere-fassung));
- der Datenschlüssel fehlt, kein gültiger Schlüssel ist, unter altem und neuem
  Namen oder in `data/` und `keys/` verschieden liegt, oder das angegebene
  Docker-Secret fehlt ([Datenschlüssel](#datenschluessel-ort));
- eine Einstellung eine Schutzschicht abschaltet und `PROTECTION_OFF_CONFIRMED`
  sie nicht nennt ([Schutz abschalten](#schutz-aus)), oder
  `APP_DELETION_STEP_UP_FROM=off` noch gesetzt ist;
- `TRUST_PROXY` das Docker-Gateway nennt oder `METRICS_TOKEN` kürzer als 24
  Zeichen ist (beides nur mit dem Namen in `PROTECTION_OFF_CONFIRMED`).

Keine Startprüfung, aber dieselbe Variable: Ist `APP_BASE_URL` gesetzt, erreichen Browser die
App nur unter diesem Namen, `localhost` oder einer IP-Adresse; jeder andere Name bekommt 421.

Der Dienst `keys` legt keinen neuen Schlüssel an, solange `./data` schon
Daten enthält ([Schlüsselordner](#schluessel-ordner)); dann starten auch `app`
und `jobs` nicht.

Laut, aber erlaubt (Warnung bei jedem Start): `DB_ALLOW_SUPERUSER=1`,
`DB_ALLOW_ROW_SECURITY_BYPASS=1`, `DB_ALLOW_WEB_ACCOUNT_ASSERT=1`,
ein Datenschlüssel unter seinem alten Namen `datenschluessel`, und jede in `PROTECTION_OFF_CONFIRMED` bestätigte Ausnahme.

<a id="schutz-aus"></a>
### Schutz abschalten nur mit Bestätigung

Bis zu dieser Fassung meldete der Start eine abgeschaltete Schutzschicht nur als
Warnung. Jetzt verweigert der Betrieb den Start, bis `PROTECTION_OFF_CONFIRMED`
in `.env` genau diese Einstellung nennt (mehrere durch Komma getrennt):

| Einstellung | Name in `PROTECTION_OFF_CONFIRMED` |
|---|---|
| `COOKIE_SECURE=0` (Betrieb ohne TLS, README „Ohne HTTPS“) | `COOKIE_SECURE` |
| `HSTS_MAX_AGE=0` | `HSTS_MAX_AGE` |
| `REQUEST_PROOF_REQUIRED_FROM=off` | `REQUEST_PROOF_REQUIRED_FROM` |
| `REQUEST_KEY_WITHOUT_ATTESTATION=1` | `REQUEST_KEY_WITHOUT_ATTESTATION` |
| `REQUIRE_SECOND_FACTOR=admins` | `REQUIRE_SECOND_FACTOR` |
| `DB_SUPERUSER_ALLOWED=1` | `DB_SUPERUSER_ALLOWED` |
| entfernte Datenbank ohne `PGSSLMODE=verify-full` | `PGSSLMODE` |
| Datenschlüssel (`DATA_KEY_FILE`, `DATA_KEY_ALT_FILE`) in `data/` | `DATA_KEY_FILE` |
| `TRUST_PROXY` nennt das Docker-Gateway (die erste Adresse des Netzes, z. B. `172.28.73.1`) | `TRUST_PROXY` |
| `METRICS_TOKEN` unter 24 Zeichen | `METRICS_TOKEN` |

Beispiel für einen Versuchsbetrieb ohne HTTPS:
`COOKIE_SECURE=0` und `PROTECTION_OFF_CONFIRMED=COOKIE_SECURE`. Jeder Start nennt
die bestätigten Ausnahmen im Protokoll. `APP_BASE_URL_MISSING_OK=1`,
`ROLE_COMBINED_CONFIRMED=1` und `PROXY_NETWORK_CONFIRMED=1` bleiben eigene
Bestätigungen.

`APP_DELETION_STEP_UP_FROM` gibt es nicht mehr: Endgültiges Löschen (ein Eintrag
im Papierkorb, Papierkorb leeren, alle Daten löschen) verlangt immer Passwort,
Code oder Passkey, auch von der App. Steht noch `APP_DELETION_STEP_UP_FROM=off`
in `.env`, startet der Betrieb nicht; die Zeile löschen. Jeder andere Wert wird
nur als veraltet gemeldet.

## Einrichten und Umstellen

<a id="image-digest"></a>
### Images als geprüfter Digest

`compose.yaml` zieht jeden Dienst ausser der Datenbank über `BRICK_IMAGE` aus `.env`, als Digest.
`sh scripts/ops/check-image.sh`
prüft mit `cosign verify` seine Signatur gegen `docker-publish.yml` auf `main`,
trägt erst dann den Digest ein und zieht die Images; scheitert die
Prüfung, ändert es nichts. Fehlt `cosign` auf dem Rechner, startet das Skript es als Container
`ghcr.io/sigstore/cosign/cosign`, per Digest festgelegt (`COSIGN_IMAGE` in der Umgebung nennt einen anderen).
Ein Image, das älter ist als das installierte, lehnt es ab: Dessen Signatur gilt weiter, ein zurückgesetzter Tag
käme also sonst durch, und die Datenbank geht nicht mit den Programmen zurück. Mit Absicht, zusammen mit einer
Sicherung aus jener Fassung: `check-image.sh --allow-downgrade`. Gehören die Dateien im Ordner zu einem anderen
Release als die Images, sagt es das Skript und nennt den `git checkout` dazu.
`BRICK_TAG` wählt, welchem Tag es folgt: `latest` (Vorgabe, neuestes Release), eine Fassung
wie `1.1` oder `1.1.0`, oder `edge` (jeder Bau von `main`).
Selbst gebaut: `BRICK_IMAGE=brickinventory:lokal`, dann `docker compose up -d --build`.

<a id="postgres-image"></a>
Die Datenbank läuft auf dem offiziellen `postgres:18-alpine`. `docker compose pull` (auch am Ende von `check-image.sh`)
holt dessen neusten Stand, `docker compose up -d` startet ihn; ein Release von uns braucht es dafür nicht. Setze den Tag
nie auf `latest` oder `18`: Eine neue Hauptversion kann die Daten nicht lesen ([PostgreSQL 18](POSTGRES-18.de.md)), und
die Debian-Images haben eine andere Benutzer-ID und Sortierung. Wer nur einen selbst geprüften Stand will, legt ihn in
einer Override-Datei fest (`image: postgres:18-alpine@sha256:…`). Die Rollen richten die Dienste `db-roles` und `db-grants` aus dem App-Image ein,
sie passen also immer zu den Migrationen. Eine eigene `compose.yaml`, die noch `POSTGRES_IMAGE` nennt, lehnt
`check-image.sh` ab ([warum und was zu tun ist](#eigenes-postgres-image)).

<a id="geheimnisse"></a>
### Geheimnisse

`SESSION_SECRET`, `DB_PASSWORD`, `DB_APP_PASSWORD`, die Passwörter von
Migrations-, System- und Web-Systemrolle (und von pgweb) liegen als Dateien in
`./secrets/` und kommen als Docker-Secrets unter `/run/secrets/` in die
Container, nicht in die Umgebung. `sh scripts/ops/setup-secrets.sh` legt fehlende
Dateien an (aus einer alten `.env` übernommen, sonst zufällig) und
überschreibt nie; `check-image.sh` ruft es mit auf. Die alten Zeilen aus
`.env` danach löschen. `./secrets/` wie `./keys/` behandeln: nicht
ins Repository, nicht neben die Sicherungen. Ein anderer Ort: `SECRETS_DIR` in `.env`;
ein älteres `./geheimnisse/` siehe [Betriebsnamen](#secrets-ordner).

<a id="datenschluessel-ort"></a>
### Datenschlüssel

Der Schlüssel der verschlüsselten Werte (API-Schlüssel, SMTP-Passwort,
Gutscheine, zweiter Faktor, E-Mail-Adressen und Namen) liegt bei einer neuen Installation in
`./secrets/data_key` ([Docker-Secret](#datenschluessel-secret)). Ältere Installationen haben ihn in
`./keys/data-key`; der Ordner ist `DATA_KEY_DIR` in `.env` (Vorgabe `./keys`). Der Rest dieses Abschnitts
betrifft sie.

Liegt noch einer in `data/.datenschluessel` (in jeder Sicherung von `data/`),
kopiert ihn der Dienst `keys` nach `./keys/data-key`, und der Start von `app`
löscht die Kopie in `data/`. Ohne `compose.yaml` verschiebt der Server ihn
selbst an den Ort aus `DATA_KEY_FILE` (Vorgabe `keys/data-key`, nur für den
Besitzer lesbar). Gelingt das nicht — Ordner nur lesbar, Docker-Secret statt
Datei, Kopie in `data/` nicht löschbar —, verweigert der Server im Betrieb den
Start. Dann von Hand:

```
docker compose down
mkdir -p keys
mv data/.datenschluessel keys/data-key
docker compose up -d
```

Mit dem Docker-Secret (Vorgabe, [unten](#datenschluessel-secret)) die Datei als
`./secrets/data_key` ablegen und `data/.datenschluessel` löschen.

`scripts/ops/backup.sh` nimmt ihn nie ins Archiv; `BACKUP_KEY_TARGET` (früher
`BACKUP_SCHLUESSEL_ZIEL`, weiter gültig) legt ihn getrennt als `data-key` ab.

<a id="schluessel-ordner"></a>
**Von `./schluessel` nach `./keys`.** Bis zu dieser Fassung hiess der Ordner
`./schluessel`, die Datei `datenschluessel` (im Wechsel `datenschluessel.alt`),
im Container `/app/schluessel`. Wer das mitgelieferte `compose.yaml` nutzt,
wählt **eines** von beiden, bevor er `docker compose up -d` aufruft:

```bash
docker compose down
mv schluessel keys                                  # a) Ordner umbenennen
# oder
echo 'DATA_KEY_DIR=./schluessel' >> .env            # b) Ordner behalten
docker compose up -d
```

Beim nächsten Start benennt der Dienst `keys` `datenschluessel` in
`data-key` und `datenschluessel.alt` in `data-key.old` um (der Inhalt bleibt
Byte für Byte derselbe). Wer keines von beiden tut und das Update wie vorgesehen mit
`sh scripts/ops/check-image.sh` beginnt, bekommt Weg b) von selbst: Gibt es nur
`./schluessel` und kein `./keys` und ist `DATA_KEY_DIR` nicht gesetzt, schreibt das
Skript einmal `DATA_KEY_DIR=./schluessel` in `.env` (wie `SECRETS_DIR` für
`./geheimnisse`). Wer ohne das Skript startet, bekommt einen leeren
Ordner `./keys`: Der Dienst `keys` bricht dann ab, weil `./data` Daten
enthält, und `app` und `jobs` starten nicht — `docker compose logs
keys` nennt die beiden Wege. Den leeren Ordner dann zuerst mit `rmdir keys`
entfernen, sonst schiebt `mv` `schluessel` in ihn hinein. Bis Dezember 2026 hiess
der Dienst selbst `schluessel` ([Alte Namen](COMPOSE.de.md#alte-namen)).

Ein **eigenes compose-File**, das `./schluessel:/app/schluessel` einhängt und
`DATA_KEY_FILE=/app/schluessel/datenschluessel` (und
`DATA_KEY_ALT_FILE=/app/schluessel/datenschluessel.alt`) ausdrücklich setzt,
läuft mit dem neuen Image unverändert weiter: Der Dienst `keys` sieht
dort nur `/app/schluessel`, behält die alten Namen und benennt nichts um;
`scripts/ops/rotate-data-key.sh` und `scripts/ops/backup.sh` finden `./schluessel`
ebenfalls. Umstellen ist freiwillig: Ordner wie oben umbenennen, dann im eigenen
File `./keys:/app/keys`, `DATA_KEY_FILE=/app/keys/data-key` und
`DATA_KEY_ALT_FILE=/app/keys/data-key.old` eintragen.

`DATA_KEY_CREATE=1` in `.env` erlaubt einen neuen Schlüssel trotz Daten in
`./data` — nur wenn der Schlüssel in `DATA_KEY` steht oder wirklich verloren
ist; was er verschlüsselt hat, ist dann nicht mehr lesbar. Auch der Server
selbst (Betrieb ohne den Dienst `keys`) legt einen fehlenden Schlüssel nur für
eine Datenbank an, die noch nie einen hatte: Steht in `run_state` die Marke
`data_key_in_use` (oder die ältere `altbestand_v2`), verweigert er den Start mit
„No data key at …“, bis der Schlüssel zurück ist oder der Prozess mit
`DATA_KEY_CREATE=1` startet.

<a id="zurueck-auf-eine-aeltere-fassung"></a>
**Zurück auf eine ältere Fassung:** Migrationen laufen nur vorwärts. Hat das
neuere Image schon Migrationen eingespielt, verweigern `migration`, `app` und
`jobs` des älteren Images den Start („The database is newer than this version
(migration …)“), statt auf einem Schema zu arbeiten, das sie nicht kennen.
Zurück geht es dann nur mit der Sicherung von vor dem Update
([Sicherung](#backup-empfaenger), `scripts/ops/restore.sh`) oder auf eine Fassung,
die diese Migration schon enthält. Ohne neue Migration startet die ältere
Fassung normal.

Datenschlüssel bei einer älteren Fassung: Das alte Image kennt nur
`./schluessel/datenschluessel` und legt sonst einen neuen Schlüssel an. Vorher
also `mkdir -p schluessel && mv keys/data-key schluessel/datenschluessel`
(bzw. innerhalb von `DATA_KEY_DIR=./schluessel`
`mv schluessel/data-key schluessel/datenschluessel`).

<a id="datenschluessel-secret"></a>
**Als Docker-Secret (Vorgabe):** `compose.yaml` hängt den Datenschlüssel als
Docker-Secret `data_key` ein, nicht mehr aus einem Volume. Die Quelle auf dem
Rechner ist `DATA_KEY_SECRET_FILE` in `.env`, sonst `./secrets/data_key`.
`sh scripts/ops/setup-secrets.sh` (auch über `scripts/ops/check-image.sh`):

- **Neue Installation** (leeres `./data`): legt `./secrets/data_key` an.
- **Bestehende Installation mit `./keys/data-key`:** Der Schlüssel bleibt Byte für
  Byte, wo er ist; das Skript schreibt einmal
  `DATA_KEY_SECRET_FILE=./keys/data-key` in `.env`. Nichts zu kopieren, kein `sudo`.
- **Schlüssel noch in `data/.datenschluessel`:** Das Skript bricht ab und nennt
  den Befehl: `sudo install -m 0444 data/.datenschluessel secrets/data_key` und
  danach `sudo rm data/.datenschluessel`.

**Upgrade-Reihenfolge:** `docker compose down`, `sh scripts/ops/check-image.sh`
(ruft `setup-secrets.sh`), `docker compose up -d`. Wer direkt `docker compose up -d`
aufruft, ohne dass die Quelle existiert, bekommt von Compose einen Fehler über die
fehlende Secret-Datei; dann das Skript nachholen. Wer schon
`COMPOSE_FILE=compose.yaml:compose.data-key-secret.yaml` in `.env` hat, kann die
Zeile löschen; die Datei wiederholt nur noch, was `compose.yaml` sagt.

Liegt die Quelle (oder `DATA_KEY_FILE` ohne Compose) innerhalb von `data/`,
verweigern Skript, Dienst `keys` und Server den Start, ausser
`PROTECTION_OFF_CONFIRMED` nennt `DATA_KEY_FILE` ([Schutz abschalten](#schutz-aus)).
Fehlt die Datei, startet der Server nicht, statt einen neuen Schlüssel anzulegen.
Die Kopie für den Notfall (`BACKUP_KEY_TARGET`) bleibt nötig: Sie gehört getrennt
von `data/` und von `secrets/` aufbewahrt.

<a id="datenschluessel-wechseln"></a>
**Wechseln** (Verdacht auf Abfluss):

```bash
sudo sh scripts/ops/rotate-data-key.sh            # alter Schlüssel → keys/data-key.old, neuer in der Secret-Datei
docker compose logs jobs | grep "key rotation"
sudo sh scripts/ops/rotate-data-key.sh finish
```

Der Dienst `jobs` schreibt beim Start alles neu, was nur der alte Schlüssel
öffnet. Wiederherstellungscodes des zweiten Faktors lassen sich nicht
umrechnen: Vor `finish` erzeugt jedes Konto mit zweitem Faktor neue Codes.
Gespeicherte Idempotenz-Antworten werden dabei verworfen.

<a id="eigene-datenbankrolle"></a>
### Datenbankrollen

| Rolle | Wer | Darf |
| --- | --- | --- |
| `brickinventory_migration` | Dienst `migration` | besitzt Datenbank, Schema, Tabellen; spielt Migrationen ein |
| `brickinventory_app` | `app` | Zeilen lesen und schreiben, unter Zeilenschutz; ein Konto nur mit dessen Sitzung oder Token |
| `brickinventory_jobs` | `jobs` | wie app (Mitglied), dazu `assert_account`: Aufträge im Namen eines Kontos |
| `brickinventory_system_jobs` | `jobs` (Arbeit über Konten hinweg) | Tabellenrechte wie `brickinventory_system`, aber `NOBYPASSRLS`: Zeilen fremder Konten nur über die Policy `system_jobs` auf den Tabellen in `jobs_tables` (`postgres/app-role.sql`) und auf den Kopien vor Migrationen |
| `brickinventory_system_web` | `app` | ohne `BYPASSRLS` und ohne Policy: als Tabellen nur globale Einstellungen, Anmeldebremse, Verwaltungsprotokoll (lesen, anfügen) und kontolose Tabellen; Konten, Zugänge, Geräte, Haushalt, Kontoeinstellungen und Aufträge nur über die `sys_*`-Funktionen der Eigentümerin (0221–0225), Sitzungen über die von 0171, Freigaben über die von 0220 |
| `brickinventory_system` | kein Dienst mehr; Reparaturen mit `psql`, eigene Werkzeuge | wie app, mit `BYPASSRLS` |

Der einmalige Dienst `db-roles` (`postgres/app-role.sql`) legt die Rollen bei
jedem `docker compose up -d` an, setzt ihre Passwörter aus `./secrets/`
und richtet die Rechte nach. Sicherungen laufen als Superuser,
`scripts/ops/restore.sh` richtet danach Migrationen und Rechte erneut ein.

<a id="rechte-nach-migration"></a>
**Rechte nach den Migrationen:** Dasselbe Skript läuft nach dem Dienst
`migration` noch einmal als Dienst `db-grants`; erst dann starten `app` und
`jobs`. Eine neue Datenbank entsteht aus `db/base.sql`, und dieses Abbild
enthält keine Rechte; auch eine neue Tabelle bekommt ihre Rechte erst hier.
Findet die Laufzeitrolle beim Start noch Lesezugriff auf `users.password_hash`,
verweigert der Server den Start und nennt diesen Schritt.

<a id="superuser-ausnahme"></a>
**Superuser-Ausnahme:** Als Superuser oder als Rolle, die den Zeilenschutz
umgeht, startet der Server im Betrieb nicht (`COPY … PROGRAM` hiesse bei einer
Lücke Codeausführung auf dem Datenbankhost; Zeilenschutz schützte nichts).
Wer das bewusst so betreibt, hebt genau die eine Sperre auf, die er braucht;
der Start warnt dann bei jedem Lauf:

| Schalter | hebt auf |
|---|---|
| `DB_ALLOW_SUPERUSER=1` | Verbindung als Superuser |
| `DB_ALLOW_ROW_SECURITY_BYPASS=1` | Laufzeitrolle ist Eigentümerin der Tabellen oder hat `BYPASSRLS` |
| `DB_ALLOW_WEB_ACCOUNT_ASSERT=1` | der reine Webprozess darf `assert_account` ausführen |
| `DB_ALLOW_JOBS_SYSTEM_BYPASS=1` | die Systemrolle des Jobs-Prozesses hat `BYPASSRLS` oder besitzt die Tabellen ([Jobs-Systemrolle](#jobs-systemrolle)) |

Der frühere Sammelschalter `DB_SUPERUSER_ALLOWED=1` setzt bis 3.0.0 weiterhin
alle drei; im Betrieb nur noch mit `DB_SUPERUSER_ALLOWED` in `PROTECTION_OFF_CONFIRMED`
([Schutz abschalten](#schutz-aus)). Besser durch den Schalter ersetzen, der
wirklich gebraucht wird.

<a id="migrationsrolle"></a>
**Migrationsrolle:** Nur der Dienst `migration` kennt ihr Passwort; er spielt
beim ersten Start das Grundschema samt erstem Verwalter ein (Startpasswort in
`docker compose logs migration` und `keys/start-password/admin.txt`), danach
offene Migrationen, und endet. `app` und `jobs` warten auf ihn und starten
nicht, solange Migrationen offen sind. Eine ältere Installation stellt mit
`sh scripts/ops/separate-roles.sh` um (wiederholbar). Prüfen:

```bash
docker compose exec postgres psql -U brickinventory -d brickinventory -c \
  "SELECT pg_get_userbyid(relowner), count(*) FROM pg_class WHERE relnamespace = 'public'::regnamespace GROUP BY 1"
```

<a id="systemrolle"></a>
**Systemrolle:** Den Zeilenschutz der Kontotabellen hebt nur
`brickinventory_system` auf (Passwort `./secrets/db_system_password`). Seit
Dezember 2026 nutzt sie kein Dienst mehr (`jobs` nimmt die
[Jobs-Systemrolle](#jobs-systemrolle)); `db-roles` legt sie weiter an, für
Reparaturen mit `psql` und eigene Werkzeuge.

<a id="systemrolle-web"></a>
**Web-Systemrolle:** Der Dienst `app` verbindet sich für Anmeldung und
Verwaltung als `brickinventory_system_web` (Passwort
`./secrets/db_system_web_password`). Gutscheine, Sammlung, Kaufpreise und
die Kopien vor Migrationen erreicht nur `jobs`; die Umschlüsselung alter Werte
läuft nur dort, `app` wartet beim Start darauf. Ohne Docker
`PGSYSTEM_WEB_USER`/`PGSYSTEM_WEB_PASSWORD` setzen.

<a id="jobs-systemrolle"></a>
**Jobs-Systemrolle:** Der Dienst `jobs` liest fremde CSV-, PDF- und Bilddateien. Für Arbeit über
Konten hinweg (Aufräumen, Umschlüsselung, Zeitpläne, fällige Verwalter-Übernahmen) verbindet er sich
als `brickinventory_system_jobs` (Passwort `./secrets/db_system_jobs_password`): dieselben
Tabellenrechte wie die Systemrolle, aber ohne `BYPASSRLS`. Fremde Zeilen öffnet je Tabelle die Policy
`system_jobs`, nur auf den Tabellen in `jobs_tables` (`postgres/app-role.sql`) und auf den Kopien vor
Migrationen; die Anmelde-Challenges des Webprozesses, `user_sessions` und jede neue Tabelle bleiben
zu. Ein Jobs-Prozess, dessen Systemrolle den Zeilenschutz aufhebt, startet im Betrieb nicht („The
system role of the jobs process lifts row security“); `DB_ALLOW_JOBS_SYSTEM_BYPASS=1` hebt das auf.
Ohne Docker `postgres/app-role.sh` mit `DB_SYSTEM_JOBS_PASSWORD` aufrufen und den Jobs-Prozess mit
`PGSYSTEM_USER=brickinventory_system_jobs` starten; ein Prozess mit `ROLE=both` setzt dazu
`PGSYSTEM_WEB_USER=brickinventory_system_web`, sonst laufen auch die Systemrahmen seiner Anfragen
unter der Jobs-Systemrolle, der die Anmelde-Challenges fehlen.

<a id="jobsrolle"></a>
**Jobs-Rolle:** Seit Migration 0150 weist die Datenbank das Konto einer Anfrage
selbst nach: Die Laufzeitrolle sieht Kontozeilen nur, wenn die Transaktion die
Sitzungs-ID oder das Token des Kontos vorlegt (`prove_account`). Aufträge
handeln ohne dieses Geheimnis; das darf nur `brickinventory_jobs`
(`assert_account`, Passwort `./secrets/db_jobs_password`). Nur der Dienst
`jobs` bekommt dieses Passwort. Ohne Docker `postgres/app-role.sh` mit
`DB_JOBS_PASSWORD` aufrufen und den Jobs-Prozess mit `PGUSER=brickinventory_jobs`
starten. Mit `ROLE=beides` verbindet der eine Prozess als Jobs-Rolle; damit
dürfte auch eingeschleuster Code in seinen Anfragen jedes Konto nennen. Wer
die Trennung will, betreibt `app` und `jobs` getrennt (`docs/SECURITY-DESIGN.md`,
„Codeausführung im Prozess“). Prüfen:

```bash
docker compose exec postgres psql -U brickinventory -d brickinventory -c \
  "SELECT r, has_function_privilege(r, 'assert_account(integer)', 'EXECUTE') FROM unnest(ARRAY['brickinventory_app', 'brickinventory_jobs']) r"
```

<a id="ca-einrichten"></a>
### Zertifikat

Das Zertifikat hält dein Reverse-Proxy. Zwei Arten gehen:

- **Öffentlicher Name** (Let's Encrypt oder eine andere öffentliche Stelle): auf den Geräten ist nichts zu installieren.
- **Eigene Zertifizierungsstelle:** ihr Wurzelzertifikat, nie ihren Schlüssel, nach `data/root-ca.crt` legen und
  `CA_CERTIFICATE=/app/data/root-ca.crt` in `.env` setzen. Die Wurzel auf jedem Gerät installieren; der Android-App
  genügt der QR-Code. Die Wurzel auf den eigenen Namen beschränken (Name Constraints), sonst gilt sie auf diesen Geräten
  für jede Adresse.

<a id="wurzelzertifikat"></a>
**Wurzel auf Geräte bringen:** von `https://<BRICK_HOST>/ca.crt` laden und vor
dem Installieren den Fingerabdruck vergleichen:

```
openssl x509 -in data/root-ca.crt -pubkey -noout \
  | openssl pkey -pubin -outform der | openssl dgst -sha256 -binary | base64
```

Derselbe Wert steht in der Web-App im Menü unter deinem Namen → Android-App → Server-Zertifikat und als
`fp` im QR-Code. Die Android-App pinnt ihn und braucht keine Installation im
System.

<a id="schluessel-behalten"></a>
**Schlüssel behalten:** Unter einer öffentlichen CA pinnt die Android-App den Schlüssel des Zertifikats. Der Proxy soll
deshalb mit demselben Schlüssel erneuern, wo er es kann; bei einem neuen fragt jede App einmal nach, ausser er wurde
vorher angekündigt oder der Server weist sich selbst aus (beides unten).

| Wo TLS endet | Was zu tun ist |
|---|---|
| Nginx Proxy Manager | Er macht bei jeder Erneuerung einen neuen Schlüssel. Nichts zu tun, solange er an `PROXY_IP` steht und dort auf Port 443 hört: Der Server weist sich selbst aus |
| Traefik | Nichts: Er erneuert seine ACME-Zertifikate mit demselben Schlüssel (hier nicht geprüft), und der Nachweis geht wie beim Nginx Proxy Manager |
| Caddy | `reuse_private_keys` im Block `tls` |
| certbot mit Nginx oder Apache | einmal `--reuse-key` bei der nächsten Erneuerung |
| andere Adresse oder anderer Port als `PROXY_IP:443` | nennen: `TLS_PROOF_ADDRESS=<Adresse>:<Port>` |
| Tunnel oder CDN (TLS endet beim Anbieter) | `TLS_PROOF_ADDRESS=off`; jede App fragt nach einem neuen Schlüssel, die schnelle Antwort ist der QR-Code |

Ob der Nachweis geht, zeigt bei der ersten Einrichtung die Prüfung auf der Anmeldeseite; später nennt das Protokoll
die erste Absage (`[tls] an app asked for the proof …`).

<a id="schluessel-ankuendigen"></a>
**Schlüssel ankündigen:** Wer den Schlüssel wechseln muss (certbot ohne
`--reuse-key`, ein eigener Proxy, ein bewusster Wechsel), erzeugt den neuen
Schlüssel vorher und trägt seinen SPKI-Fingerabdruck in `.env` ein:

```sh
openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out next.key
openssl pkey -in next.key -pubout -outform der | openssl dgst -sha256 -binary | base64
# TLS_NEXT_SPKI=<Ausgabe>
```

Die App liest den Wert bei jedem API-Aufruf aus dem Kopf `X-Tls-Next-Spki`, aber
nur über eine Verbindung mit dem alten, gepinnten Schlüssel; wer kurz das DNS
kontrolliert, kann so nichts ankündigen. Nach ein paar Tagen, wenn alle Geräte
einmal synchronisiert haben, das Zertifikat mit `next.key` erneuern (certbot:
`--csr` oder `--key-path`). Die App wechselt dann ohne Frage. Was angekündigt
ist, zeigt `/.well-known/brickinventory-next-key.json`. Ein nicht angekündigter
Wechsel fragt weiter nach dem QR-Code, ausser der Server kann sich selbst ausweisen (nächster Absatz).

<a id="server-nachweis"></a>
**Der Server weist sich selbst aus:** Eine angemeldete App bittet zuerst den Server, einen neuen Schlüssel selbst zu
bestätigen. Dafür schaut der Server sein Zertifikat dort nach, wo TLS endet. Ohne Wert fragt er die eine Adresse aus
`TRUST_PROXY` (`PROXY_IP`) auf Port 443 und gibt keinen Nachweis, wenn der öffentliche Name einen anderen Schlüssel
zeigt. Hört dein Proxy anderswo, ihn in `.env` nennen, so wie ihn der App-Container erreicht:
`TLS_PROOF_ADDRESS=172.28.73.10:8443` (IP-Adresse oder Containername). Eine genannte Adresse gilt ohne diesen zweiten
Blick: Es muss die Stelle sein, deren Zertifikat die App sieht; hinter einem Tunnel oder CDN, wo TLS anderswo endet,
`TLS_PROOF_ADDRESS=off` setzen, sonst meldet die App einen anderen Server. Der öffentliche Name wird abgelehnt: Wer
sein DNS kontrolliert, würde sonst bestätigt.

<a id="vorgelagerter-proxy"></a>
### Reverse-Proxy

Die App veröffentlicht keinen Port. Dein Reverse-Proxy tritt ihrem Netz an `PROXY_IP` bei (Vorgabe `172.28.73.10`) und
leitet an `http://app-brickinventory:3000` weiter; die Schritte und was er mitgeben muss, stehen in `README.md`,
„Reverse-Proxy“.

<a id="runde-24"></a>
`TRUST_PROXY` nimmt ohne Weiteres nur einzelne
Adressen oder Netze bis 8 Adressen (IPv4 `/29`, IPv6 `/120`); ein weiteres Netz
braucht zusätzlich `PROXY_NETWORK_CONFIRMED=1` in `.env`, höchstens `/16` bzw. `/64`.

<a id="backup-empfaenger"></a>
### Sicherung

`scripts/ops/backup.sh` sichert nur verschlüsselt an einen age-Empfänger:

1. Auf einem **anderen** Rechner `age-keygen -o backup-schluessel.txt`, die
   Datei offline aufbewahren.
2. Den öffentlichen Schlüssel (`age1…`) in `./backup-recipients.txt`
   eintragen, einen je Zeile.
3. `apt install age`, dann `./scripts/ops/backup.sh`.
4. Probe: `BACKUP_AGE_IDENTITY=backup-schluessel.txt ./scripts/ops/restore.sh
   backups/db_….sql.gz.age backups/data_….tar.gz.age`.

Unverschlüsselt nur mit `BACKUP_PLAINTEXT=yes`.

Den Datenschlüssel nimmt `backup.sh` nie mit. Wer zusätzlich den ganzen
Installationsordner sichert (rsync, NAS-Schnappschuss), schliesst `keys/` und
`secrets/` dort aus und bewahrt den Schlüssel einmal getrennt auf (README,
„Sicherung“); `BACKUP_KEY_TARGET` legt ihn bei jedem Lauf an einen anderen Ort.

Nach einer vollständigen Sicherung schreibt das Skript die Zeit nach
`data/.last-backup`. `GET /api/v2/admin/cache-stats` liefert sie als `last_backup_at` für die eigene
Überwachung; die Seiten der App zeigen sie nicht.

<a id="backup-vollstaendig"></a>
Das Skript bricht ab, statt unvollständig zu sichern: Ist unter `data/` etwas
nicht lesbar oder scheitert `tar`, endet es mit Exit 1 und entfernt das halbe
Archiv. Es muss als root oder unter der UID von `brickinv` laufen (Cron als
root, Beispiel im Kopf von `scripts/ops/backup.sh`).

<a id="heimnetz-sperre"></a>
### Kein Weg ins Heimnetz (optional)

`postgres`, `db-roles`, `db-grants` und `migration` hängen nur am internen Netz `db-net`;
`keys` und `data-permissions` laufen ohne Netz. `app` und
`jobs` brauchen das Internet; den Ausgang ins LAN sperrt eine
Regel in `DOCKER-USER`. Das Netz von `app`, `jobs` und deinem Reverse-Proxy ist fest
`172.28.73.0/24`; ein Proxy, der auch andere Rechner im LAN bedient, braucht dafür eine eigene `RETURN`-Regel. Als root, mit der Adresse des eigenen Routers:

```bash
N=172.28.73.0/24 ROUTER=192.168.1.1
iptables -N BRICK-LAN 2>/dev/null || iptables -F BRICK-LAN
# Antworten auf Verbindungen von aussen, Verkehr im eigenen Netz, DNS über den Router
iptables -A BRICK-LAN -m conntrack --ctstate ESTABLISHED,RELATED -j RETURN
iptables -A BRICK-LAN -d "$N" -j RETURN
iptables -A BRICK-LAN -d "$ROUTER" -p udp --dport 53 -j RETURN
iptables -A BRICK-LAN -d "$ROUTER" -p tcp --dport 53 -j RETURN
# Alles andere in private Netze: abgewiesen
for z in 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 169.254.0.0/16 100.64.0.0/10; do
  iptables -A BRICK-LAN -d "$z" -j REJECT
done
iptables -C DOCKER-USER -s "$N" -j BRICK-LAN 2>/dev/null || iptables -I DOCKER-USER -s "$N" -j BRICK-LAN
```

Ein Mailserver im LAN braucht vor der Schleife eine eigene `RETURN`-Regel.
Nach einem Neustart sind die Regeln weg (`netfilter-persistent save`).
Rücknahme: `iptables -D DOCKER-USER -s 172.28.73.0/24 -j BRICK-LAN`.

<a id="ein-web-prozess"></a>
<a id="mehrere-web-prozesse"></a>
<a id="eigentuemer-der-daten"></a>
### Eigentümer der Daten

`app` und `jobs` laufen als `brickinv` mit **UID 101 und GID 102**, fest im
Image. Frühere Images vergaben die UID beim Bauen; ein neueres Basis-Image hat
sie von 100 auf 101 verschoben. Was der Server mit `umask 077` geschrieben hat
(Vorschaubilder `*_thumb.jpg`, Anleitungen, Uploads), gehört dann der alten UID
mit Modus 0600 und ist für den Server nicht lesbar: In der Finanzansicht und
anderswo fehlten viele Bilder.

Der Dienst `data-permissions` repariert das beim Start (`BRICKINV_CHOWN=auto`).
Liegt `./data` auf **NFS mit `root_squash`** oder **SMB/CIFS**, darf root im
Container den Eigentümer nicht ändern; der Start meldet dann
`[data-permissions] WARNUNG: … Einträge gehoeren weiterhin nicht brickinv` mit dem
Befehl für den Host. Einmal auf dem NAS bzw. dem Host ausführen und neu
starten:

```sh
chown -R 101:102 /pfad/zu/brickinventory/data
docker compose up -d
```

Wer die Reparatur erzwingen will (Laufwerk erlaubt chown):
`BRICKINV_CHOWN=always docker compose run --rm data-permissions`, danach
`docker compose up -d`. Bei SMB/CIFS mit fest eingestelltem Besitzer
(`BRICKINV_CHOWN=never`) gehören in die Einhängeoptionen `uid=101,gid=102`.

<a id="nfs-pfad"></a>
**Netzlaufwerk: jeder Ordner im Pfad muss durchquerbar sein.** Die Dienste lesen ihre Dateien als
`postgres` (UID 70) und `brickinv` (UID 101: `db-roles`, `db-grants`, `migration`, `app`, `jobs`), nicht als root. Dafür braucht jeder Ordner vom Einhängepunkt bis zur Datei das
Recht `x` für diese Benutzer, auch wenn die Datei selbst `777` hat. Manche NAS (beobachtet bei UniFi
Drive im Isolated Mode) setzen die Wurzel der Freigabe auf `770` und melden die Sperre im Container
als `Stale file handle` (`ESTALE`) statt `Permission denied`; `db-roles` endet dann mit
`DB_PASSWORD_FILE="/run/secrets/db_password" is not readable (ESTALE)`. Prüfen und beheben:

```sh
sudo docker run --rm --user 70 -v "$PWD/secrets/db_password:/x:ro" alpine cat /x >/dev/null && echo ok
ls -ld /pfad/zum/einhaengepunkt /pfad/zum/einhaengepunkt/brickinventory   # x für alle?
sudo chmod 755 /pfad/zum/einhaengepunkt
```

### Mehrere Web-Prozesse

Was über Anfragen hinweg schützt, liegt in PostgreSQL: Anfragebudget, PDF-Tickets,
Anmeldebremsen, die Sperre für unbekannte Tokens (Zähler und Sperre), die
Kontoschranke für gleichzeitige Uploads, Gutschein-PDFs, Ereignisströme und
Datenexporte samt der Grenze von zwei Exporten auf der ganzen Instanz
(Advisory Locks auf einer eigenen Verbindung je Prozess, `src/http/accountLimit.ts`;
ein abgestürzter Prozess gibt seine Plätze mit der Verbindung frei) und die belegten
Bytes des Upload-Kontingents (an den Zeilen der Dateien, Migration 0252). Je Prozess
bleibt dort nur die Buchung eines Uploads, der gerade geschrieben wird; was zwei Prozesse
zusammen durchlassen, fängt die Prüfung nach dem Schreiben ab. Mehrere
`app`-Prozesse hinter einem Lastverteiler teilen das (`docker compose up --scale
app=2`). Je Prozess bleiben nur Warteschlangen, die dessen eigene Mittel schützen
(Katalogseiten vor dem eigenen Verbindungspool, CDN-Abrufe des Bild-Proxys, Gutschein-PDFs), die
Drossel der CSP-Berichte, die dessen Protokoll schützt, und die Grenzen je Adresse vor den Anmelde- und Freigabepfaden
(120 und 3000 Anfragen je Minute, `src/http/addressLimit.ts`): Mit `--scale app=2` kommt doppelt so viel durch, die
Zähler für Fehlversuche bleiben gemeinsam. Ausser diesen Grenzen nennt jede ihren Grund in
`REASONS` (`src/infra/processWide.ts`). Eine beendete Sitzung sieht ein anderer
Prozess bis zu 5 s später (Sitzungsversion im Zwischenspeicher).

<a id="ausweichnamen"></a>
## Fassungen und Ausweichwege

Der Server trägt eine semantische Fassung (`version` in `package.json`, ab 1.0.0); `GET
/api/v2/health` nennt sie als `release`, seit Dezember 2026 nur angemeldeten Verwaltern (die Seite
„Mehr“ zeigt sie dort); die Anmeldeseite nennt keine Fassung mehr. Jeder
Ausweichweg für eine frühere Fassung steht in `compat.json` mit der Fassung, ab der er
entfällt (`removeAfter`), und mit dem Tag, an dem er spätestens geht (`sunset`); `npm run lint`
schlägt fehl, sobald die Fassung oder der Tag erreicht ist. Fällt einer weg, steht er hier unter
„Brechende Schritte“.

Routen und Antworten, die nur noch für veröffentlichte Clients bleiben, nennen ihren Eintrag im
Vertrag (`legacy`). Ihre Antworten tragen `Deprecation` (RFC 9745, Tag der Markierung aus `since`)
und `Sunset` (RFC 8594, aus `sunset`); eine Antwort, die nur eine ältere App bekommt (`appBelow`),
trägt sie nur für diese. Heute: `GET /api/v2/catalog/bricklink` (alle Aufrufer) und
`GET /api/v2/trash` (Apps unter `X-App-Api` 3) und `DELETE /api/v2/trash/:id` (Apps unter `X-App-Api` 4,
die den Eintrag bis 2027-02-01 ohne Step-up löschen dürfen) sowie `GET /api/v2/sets` und die Listen unter
`/api/v2/finance/`, wenn ein Aufrufer weder `page_size` noch `cursor` nennt (`unpaged-lists`: die ganze Liste in einer
Antwort, bis 2027-12-31; eine Browser-Sitzung bekommt schon jetzt die ersten 500). Die übrigen Einträge sind Felder oder Lesewege
ohne eigene Route; ihr Ende steht nur in `compat.json` und im OpenAPI-Vertrag (`deprecated`).

## Ausweichnamen und ihr Ende

Jede Umbenennung ins Englische (Dezember 2026) liess einen Ausweichweg für den alten
Namen. Sie fallen gemeinsam mit der ersten Fassung ab dem **1. Januar 2028**, im
selben Zug wie das jährliche Abschneiden alter Migrationen
([MIGRATIONS.md](MIGRATIONS.de.md)). Bis dahin nennt der Start jeden benutzten alten
Namen mit diesem Datum (Variablen: Server-Log „variable renamed … old name works until
2028-01-01“; mit `compose.yaml` sieht der Server den alten Namen nicht, weil Compose den Wert unter dem neuen
weitergibt, also selbst in `.env` nachsehen). Das Datum steht als `promisedUntil`
in `compat.json`; ab diesem Tag schlägt `npm run lint` fehl, bis die Ausweichwege entfernt
sind, auch wenn bis dahin keine Fassung 3.0.0 erschienen ist.

| Alter Name | Neuer Name | Ausweichweg |
| --- | --- | --- |
| Umgebungsvariablen (`ROLLE`, `ERFASSUNG_ZEITZONE`, … — die eine Liste: `variables` von `env-renamed-variables` in `compat.json`) | englische Namen in `.env.example` | der Server liest den alten Namen, wenn der neue fehlt; `compose.yaml` und `scripts/ops` nennen genau dieselben Paare (`check-renamed-variables.js`) |
| `GEHEIMNIS_ORDNER`, `PGDATEN_ORDNER` | `SECRETS_DIR`, `PG_DATA_DIR` | `${NEW:-${OLD}}` in `compose.yaml` |
| Dienste `schluessel`, `daten-rechte`, `db-rolle` | `keys`, `data-permissions`, `db-roles` | Platzhalterdienste im Profil `legacy-names` ([Alte Namen](COMPOSE.de.md#alte-namen)) |
| Ordner `./schluessel`, Dateien `datenschluessel`, `datenschluessel.alt` | `./keys`, `data-key`, `data-key.old` | Dienst `keys` benennt die Dateien um; `check-image.sh` schreibt `DATA_KEY_DIR=./schluessel`, wenn nur der alte Ordner da ist ([Schlüsselordner](#schluessel-ordner)) |
| Spalte `pruefsumme` in `schema_migrations` | `checksum` | `db/migrate.ts` benennt sie einmal um |
| Herzschlagdatei `/tmp/brickinventory-jobs.lebt` | `/tmp/brickinventory-jobs.alive` | der Jobs-Prozess schreibt beide |
| CSP-Pfad `/csp-bericht` | `/csp-report` | der Server nimmt Berichte unter beiden an |

Gespeicherte Werte ([ADR 0004](../adr/0004-german-names-that-stay.de.md)) sind keine
Ausweichnamen und bleiben.

## Brechende Schritte je Fassung

Ab Migration 0050; eine Zeile je Änderung, die von Hand etwas verlangt oder
eigene Werkzeuge bricht. Was hier nicht steht, erledigt `docker compose up -d`.

<a id="gateway-und-metrik-token"></a>
- **Zwei weitere Einstellungen verweigern den Start (2.8.0):** `TRUST_PROXY` mit dem Gateway des Docker-Netzes (von dort
  kommt jeder, der einen veröffentlichten Port erreicht, und könnte jede Adresse angeben) und ein `METRICS_TOKEN` unter
  24 Zeichen. Den Proxy mit der Adresse `PROXY_IP` ins Netz nehmen ([Reverse-Proxy](#vorgelagerter-proxy)); ein neues
  Token: `openssl rand -hex 24`. Wer es behalten will: [Schutz abschalten](#schutz-aus). Die Vorgabe von Compose ist
  nicht betroffen.
<a id="einstellungen-import-step-up"></a>
- **Der Import der Einstellungsdatei verlangt Passwort oder Passkey (2.8.0):** Eigene Skripte schicken `admin_password`
  (oder `passkey` als JSON-Text) als Formularfeld **vor** der Datei von `POST /api/v2/settings/import`; ohne bekommen sie
  403. Der Gutschein-Export nennt unlesbare Karten im Kopf `X-Voucher-Findings` (JSON: `total`, `open`, `ids`) statt in
  `X-Gutschein-Befunde`.
<a id="api-strenger"></a>
- **Strenger für eigene Werkzeuge, die die API aufrufen (2.8.0):** Für Web-App und Android-App ist nichts zu tun.
  - `PUT` auf ein Teil oder eine Minifigur mit neuer `quantity` oder `quantity_delta` übergeht `unit_price` und
    `condition` derselben Anfrage und nennt sie in `ignored`. Schicke sie in einer eigenen Anfrage ohne neue Menge.
  - Wird der letzte Kauf gelöscht, kommt der Eintrag in den Papierkorb; die Antwort nennt ihn in `trash`.
  - `Idempotency-Key` bei einem Upload ergibt 400 (`idempotency_key_upload`).
  - CSV-Importe lehnen eine Datei eines anderen Imports ab (`csv_wrong_file`), ebenso Zeilen mit unlesbarer Anzahl,
    Farb-ID oder Setnummer oder mit einem Kaufdatum in der Zukunft; eine solche Zeile zählt in `errors`.
  - Ein Import, den dieses Update unterbricht, kann mit «unterbrochen, als ein Teil der Datei schon gespeichert war»
    enden: Die alte Fassung hielt nicht fest, welche Zeilen sie gebucht hatte. Prüfe den
    Bestand, bevor du die Datei noch einmal einliest.
<a id="eigenes-postgres-image"></a>
- **Das Image `brickinventory-postgres` wird nicht mehr gebaut (2.8.0):** Es diente nur noch Compose-Dateien von vor 2.7.0.
  Wer die `compose.yaml` ab 2.7.0 nutzt, muss nichts tun. Eine eigene `compose.yaml`, die `POSTGRES_IMAGE` nennt,
  übernimmt **vor** dem Update `postgres`, `db-roles` und `db-grants` aus der Datei dieser Fassung; der Datenordner
  bleibt. Mit dem alten Image blieben neue Tabellen ohne Rechte, darum hält `check-image.sh` dort an und ändert
  nichts. Es entfernt auch die Zeile `POSTGRES_IMAGE` aus `.env`.
<a id="ohne-caddy"></a>
<a id="caddy-image"></a>
- **Caddy gehört nicht mehr dazu, PostgreSQL ist das offizielle Image (2.7.0):** HTTPS kommt vom eigenen Reverse-Proxy;
  ohne einen gibt es kein HTTPS mehr, also **vor** dem Update einrichten. Daten, Volumes und Konten bleiben.
  1. Die neue `compose.yaml` übernehmen (der `git checkout` der Fassung macht das). Eine Override-Datei darf `caddy`,
     `caddy-permissions` und die Volumes `ca-root`/`ca-wurzel` nicht mehr nennen, sonst startet Compose nicht.
  2. Dein Proxy tritt dem Netz der App bei (`BRICK_NETWORK_NAME`), und `PROXY_IP` in `.env` wird seine Adresse. Stand er vor Caddy,
     ist das der Wert von `UPSTREAM_PROXY` (z. B. `PROXY_IP=172.28.73.20`).
  3. Sein Ziel von `https://caddy:443` (oder Port 443 des Rechners) auf `http://app-brickinventory:3000` ändern. Er muss
     `X-Forwarded-For` und `X-Forwarded-Proto: https` mitschicken ([README](../../README.de.md#eigener-proxy)).
  4. `sh scripts/ops/check-image.sh`, dann **`docker compose up -d --remove-orphans`**: Ohne die Option läuft der alte
     Caddy-Container weiter, mit Port 80 und 443 und der Adresse `172.28.73.10`.
  5. Dafür sorgen, dass Apps nicht bei jedem erneuerten Zertifikat nachfragen: Was dein Proxy dazu braucht, steht in der
     Tabelle [Schlüssel behalten](#schluessel-behalten) (ab 2.8.0 meist nichts).

  Wer Caddys eigene CA nutzte, installiert die Wurzel des neuen Zertifikats auf den Geräten oder nimmt einen
  öffentlichen Namen; die Android-App fragt einmal nach und wird mit dem QR-Code neu verknüpft. Wer die alte Wurzel behalten
  will, gibt seinem Proxy die Zertifikate aus `./caddy` und nennt `root.crt` mit `CA_CERTIFICATE`. Läuft alles, kann der
  Ordner `./caddy` weg (er enthält private Schlüssel). Diese Zeilen in `.env` wirken nicht mehr: `UPSTREAM_PROXY`,
  `CADDY_IMAGE`, `POSTGRES_IMAGE`, `BRICK_TLS`, `ACME_EMAIL`, `HTTPS_BIND`, `CADDY_DIR`, `CADDY_ENABLED`,
  `CADDY_MEM_LIMIT`, `CADDY_CPUS`, `CA_WITHOUT_NAME_CONSTRAINTS`. Die Images `brickinventory-caddy` und
  `brickinventory-postgres` bleiben auf Docker Hub, bekommen aber keine Updates mehr.
<a id="preisdienst"></a>
- **Zwei Preisdienste (2.4.0, Migrationen 0323 und 0324):** Jeder gespeicherte Preis nennt jetzt seinen Dienst. Während
  des Updates kann der alte Web-Prozess Preise lesen, aber keine neuen speichern; der nächste Preislauf wiederholt sie.
  Auch eine ältere Fassung kann mit dem neuen Schema keine Preise speichern, der Weg zurück ist also die Sicherung. Es
  ändert sich nichts, bis ein Verwalter einen Schlüssel für Brick Owl einträgt und den Dienst wählt; eigenes SQL auf den
  Preistabellen braucht `source` in der Bedingung.
<a id="app-zertifikate"></a>
- **Die veröffentlichte App gilt ohne Einstellung (Dezember 2026):** Die Zertifikate der App aus Google
  Play und des früheren APK von GitHub sind eingebaut; `PASSKEY_ANDROID_CERTIFICATES` **ergänzt** sie nun.
  Eine Zeile mit genau diesen beiden Werten kann weg. Ohne sie konnte keine App ihren Zugang ans Gerät
  binden, und jede Anmeldung in der App endete nach zehn Minuten, seit Signaturen Pflicht sind; Zugänge,
  die noch ungebunden sind, [melden sich einmal neu an](#anfragesignatur-vorgabe). `/.well-known/assetlinks.json` antwortet damit
  auf jedem Server. Wer bewusst nur einen eigenen Bau eingetragen hatte, setzt `only:` vor die Liste;
  `only:` allein nimmt keine App an, wie bisher ein leerer Wert. Der Start warnt, wenn die Liste leer ist,
  während Signaturen Pflicht sind.
<a id="container-namen"></a>
- **Container heissen Dienst zuerst (2.1.0, Dezember 2026):** `app-brickinventory`, `db-brickinventory`,
  `jobs-brickinventory`, `caddy-brickinventory` usw. statt `brickinventory-app`, …. `docker compose up -d` ersetzt
  die Container; Daten, Volumes, Dienstnamen und `.env` bleiben. Ein eigener Proxy, der
  an `brickinventory-app:3000` leitet, muss auf `app-brickinventory:3000` umgestellt werden; eigene Skripte mit
  `docker exec` oder `docker logs` brauchen die neuen Namen (oder `docker compose exec app` mit dem Dienstnamen).
<a id="personenbezogene-daten"></a>
- **Adressen und Namen verschlüsselt (Dezember 2026, Migrationen 0260–0261):** E-Mail-Adressen,
  Vor- und Nachnamen und die Angaben zum Gast einer Freigabe stehen nur noch verschlüsselt in der
  Datenbank ([SECURITY.md](../../../SECURITY.de.md#personenbezogene-daten)). Der Dienst `jobs`
  verschlüsselt den Bestand bei seinem nächsten Start, auch in den Kopien vor Migrationen; bis dahin
  findet die Anmeldung ältere Zeilen weiter über den Klartext. Ohne Datenschlüssel ist die
  Datenbank damit nicht mehr lesbar: Schlüssel und Backup gehören beide gesichert, getrennt
  voneinander. Eigene Werkzeuge, die `users.email` oder `first_name` direkt lesen, sehen Chiffrat;
  `sys_account_*`-Funktionen, die nach einer Adresse suchen, nehmen zusätzlich die Suchwerte.
- **Abgeschaltete Schutzschichten nur bestätigt (Dezember 2026):** `COOKIE_SECURE=0`,
  `HSTS_MAX_AGE=0`, `REQUEST_PROOF_REQUIRED_FROM=off`, `REQUIRE_SECOND_FACTOR=admins`,
  `DB_SUPERUSER_ALLOWED=1`, eine entfernte Datenbank ohne `verify-full` und ein Datenschlüssel in
  `data/` verweigern im Betrieb den Start, bis `PROTECTION_OFF_CONFIRMED` sie nennt
  ([Schutz abschalten](#schutz-aus)). `APP_DELETION_STEP_UP_FROM` entfällt; `off` verweigert den Start.
  Endgültiges Löschen verlangt immer den Step-up, auch der Einzeleintrag im Papierkorb und die App;
  nur veröffentlichte Apps unter `X-App-Api` 4 löschen den Einzeleintrag bis 2027-02-01 noch ohne.
- **Datenschlüssel als Docker-Secret (Dezember 2026):** `compose.yaml` hängt ihn als Secret
  `data_key` ein. Vor `docker compose up -d` einmal `sh scripts/ops/check-image.sh` (oder
  `sh scripts/ops/setup-secrets.sh`): Es trägt für ein bestehendes `./keys/data-key`
  `DATA_KEY_SECRET_FILE` in `.env` ein ([Docker-Secret](#datenschluessel-secret)).
<a id="latest-ist-release"></a>
- **`latest` ist das neueste Release (Dezember 2026):** Ein Bau von `main` heisst `edge` und
  `sha-…`; `latest`, `X.Y` und `X.Y.Z` setzt erst ein Release-Etikett `vX.Y.Z` auf dasselbe,
  schon signierte Digest (`docs/RELEASING.md`). Wer weiter jedem Bau von `main` folgen will,
  setzt `BRICK_TAG=edge` in `.env`; wer bei einer Fassung bleiben will, `BRICK_TAG=1.1`. Die
  Signaturprüfung von `check-image.sh` bleibt dieselbe (`docker-publish.yml` auf `main`).

<a id="startpasswort-ort"></a>
- **Startpasswort neben dem Datenschlüssel (Dezember 2026):** Das Startpasswort des ersten
  Verwalters liegt in `keys/start-password/admin.txt` statt in `data/admin-startpasswort.txt`,
  damit keine Sicherung von `data/` ein gültiges Verwalterpasswort trägt. Der Dienst `keys` legt den
  Ordner an, `migration` hängt nur ihn beschreibbar ein und verschiebt eine alte Datei aus `data/`
  beim nächsten Start; `backup.sh` lässt den alten Ort aus. Eine **eigene Compose-Datei** ergänzt
  beim Migrationsdienst `- ${DATA_KEY_DIR:-./keys}/start-password:/app/keys/start-password` und die
  Abhängigkeit von `keys`; sonst bleibt die alte Datei liegen (der Start warnt). Ohne Docker liegt
  der Ordner unter `keys/` neben `data/`.
<a id="datenexport-schranke"></a>
- **Datenexport mit Schranke (Dezember 2026):** `GET /api/v2/settings/export/data` läuft je Konto
  einmal (sonst 429) und auf der Instanz höchstens zweimal gleichzeitig (sonst 503 mit
  `Retry-After`). Das Archiv entsteht in `data/export-tmp` und wird nach dem Senden gelöscht;
  `backup.sh` lässt den Ordner aus.

<a id="anmeldetabellen-funktionen"></a>
- **Anmeldetabellen nur über Funktionen (Dezember 2026, Migrationen 0170–0172):** Sitzungen und
  zweiter Faktor gehen nur noch über Funktionen; `docker compose up -d` spielt die Migrationen ein,
  danach nimmt `db-grants` (`postgres/app-role.sh`) beiden Systemrollen die Tabellenrechte. Wer
  ohne Docker betreibt, ruft danach `postgres/app-role.sh` auf; sonst verweigert der reine
  Webprozess den Start („still reaches user_sessions … directly“). Tabellen mit Policies erzwingen
  den Zeilenschutz jetzt auch für ihre Eigentümerin (`FORCE`); die Datenbank-Eigentümerin
  (Migrationsrolle) behält ihren Weg über die Policy `database_owner`. Eigene Werkzeuge, die
  `user_sessions` mit der Systemrolle lesen, lesen sie nur noch als Eigentümerin oder Superuser.
<a id="startsperren-einzeln"></a>
- **Datenbank-Startsperren einzeln (Dezember 2026):** `DB_SUPERUSER_ALLOWED=1` wirkt bis 3.0.0
  weiter, warnt aber; ersetzen durch `DB_ALLOW_SUPERUSER`, `DB_ALLOW_ROW_SECURITY_BYPASS` oder
  `DB_ALLOW_WEB_ACCOUNT_ASSERT` ([Superuser-Ausnahme](#superuser-ausnahme)).
<a id="anfragesignatur-vorgabe"></a>
- **Anfragesignatur ab sofort Pflicht (Dezember 2026):** Ohne `REQUEST_PROOF_REQUIRED_FROM` endet jeder
  App-Zugang ohne Geräteschlüssel mit diesem Update, spätere zehn Minuten nach der Anmeldung, auch ohne
  `NODE_ENV=production` (frühere Fassungen kündigten den 1. Februar 2027 an). Wer die App mit einem solchen
  Zugang nutzte, meldet sich einmal neu an, mit einer aktuellen App (seit android-v2026.12.13.1); noch nicht
  gesendete Änderungen bleiben auf dem Gerät und gehen danach hinaus. Ebenso enden Gastsitzungen von Freigaben
  in der App ohne Geräteschlüssel. Wer älteren Apps Zeit geben will, setzt vor dem Update einen späteren Tag,
  zum Beispiel `REQUEST_PROOF_REQUIRED_FROM=2027-02-01`.
  Die Verwaltung zeigt unter „Jobs“, wie viele Zugänge noch ungebunden sind. Mit
  `REQUEST_PROOF_REQUIRED_FROM=off` bleibt alles wie bisher (der Betrieb startet nur mit `REQUEST_PROOF_REQUIRED_FROM` in `PROTECTION_OFF_CONFIRMED`, [Schutz abschalten](#schutz-aus)), mit einem eigenen
  Tag gilt dieser. API-Tokens für eigene Skripte (`token-create`) fallen darunter und enden
  zudem nach `WEB_TOKEN_MAX_DAYS` (Vorgabe 30 Tage, bisher `TOKEN_MAX_DAYS`); ein bestehender
  Token behält sein Ende.
<a id="jobs-systemrolle-neu"></a>
- **Jobs-Systemrolle (Dezember 2026):** `jobs` verbindet sich für Arbeit über Konten hinweg als
  `brickinventory_system_jobs` statt `brickinventory_system` (`NOBYPASSRLS`, Policies `system_jobs`).
  `sh scripts/ops/check-image.sh` legt `./secrets/db_system_jobs_password` an, `docker compose up -d`
  erledigt den Rest. Wer `compose.yaml` nicht aus dem Release nimmt oder ohne Docker betreibt: Datei
  mit `sh scripts/ops/setup-secrets.sh` anlegen, `postgres/app-role.sh` mit `DB_SYSTEM_JOBS_PASSWORD`
  laufen lassen und `PGSYSTEM_USER` des Jobs-Prozesses umstellen; sonst verweigert er den Start
  ([Jobs-Systemrolle](#jobs-systemrolle)).
<a id="web-systemrolle-funktionen"></a>
- **Web-Systemrolle nur über Funktionen (Dezember 2026, Migrationen 0221–0225):** Die Policy
  `system_web` (`USING (true)`) entfällt ganz. `docker compose up -d` spielt die Migrationen ein und
  gibt der Web- und der Jobs-Systemrolle die neuen `sys_*`-Funktionen; danach nimmt `db-grants`
  (`postgres/app-role.sh`) der Web-Systemrolle `users`, `user_settings`, `api_tokens*`, `passkeys`,
  die Anmelde-Challenges, Geräte- und Anfrageschlüssel, Haushalt, `admin_takeovers`, `jobs`, die
  Zähler `parts_version_user`/`valuation_version_user` und die Nummernspalten von `sets`, `parts`,
  `minifigs`. Wer ohne Docker betreibt, ruft danach `postgres/app-role.sh` auf; sonst verweigert der
  reine Webprozess den Start („still reaches … users … directly“). Eigene Werkzeuge, die mit der
  Web-Systemrolle Konten lesen, nehmen die Funktionen oder die Eigentümerin.
<a id="web-systemrolle-ohne-bypass"></a>
- **Web-Systemrolle ohne `BYPASSRLS` (Dezember 2026, Migration 0183):** `db-grants` setzt die Rolle
  `NOBYPASSRLS` und legte je gewährter Tabelle mit Zeilenschutz die Policy `system_web` an (seit
  0221–0225 keine mehr, siehe oben). Mit
  `docker compose up -d` geschieht das von selbst (neues Datenbank-Image). Wer `postgres/app-role.sh`
  von Hand fährt, ruft es nach den Migrationen erneut auf; sonst verweigert der Webprozess den Start
  („the role for cross-account work is subject to row security“).
<a id="zweiter-faktor-alle"></a>
- **Zweiter Faktor für alle (Dezember 2026, Vorgabe):** Ohne `REQUIRE_SECOND_FACTOR` gilt jetzt
  `all`, auch für eine bestehende `.env` ohne die Zeile: Jedes Konto ohne Code-Generator richtet
  nach der nächsten Anmeldung zuerst einen ein. Wer es bei Verwaltern belassen will, setzt
  `REQUIRE_SECOND_FACTOR=admins` und `PROTECTION_OFF_CONFIRMED=REQUIRE_SECOND_FACTOR` ([Schutz abschalten](#schutz-aus)). Bisher (wahlweise): `REQUIRE_SECOND_FACTOR=all` in `.env`
  lässt jedes Konto ohne Code-Generator nach der Anmeldung nur noch diesen einrichten (wie bisher
  Verwalter); ein Konto mit „Nur Passkey“ und Passkey ist ausgenommen. Ohne die Zeile ändert sich
  nichts. Migration 0164 (`users.passkey_only`) spielt `docker compose up -d` ein; wer ohne Docker
  betreibt, ruft danach wie immer `postgres/app-role.sh` auf.
<a id="rolle-getrennt"></a>
- **Kombinierter Prozess nur noch bestätigt (Dezember 2026):** Das Image gibt
  kein `ROLE=both` mehr vor, und ein Prozess mit `ROLE=both` (oder ganz ohne
  `ROLE`) startet im Betrieb nicht mehr, sondern meldet `[start] ROLE=both …
  start refused`. Das mitgelieferte `compose.yaml` setzt `ROLE: web` bei `app`
  und `ROLE: jobs` bei `jobs` und braucht nichts. Eine **eigene Compose-Datei**
  ergänzt `ROLE: web` beim Web-Dienst und `ROLE: jobs` beim Job-Dienst. Wer
  bewusst nur einen Prozess betreibt (`npm start`, ein einzelner Container),
  setzt `ROLE_COMBINED_CONFIRMED=1` in `.env`. `STRICT_ROLE` entfällt: die
  Verweigerung ist jetzt die Vorgabe. `npm run dev` (`NODE_ENV=development`)
  startet kombiniert wie bisher.
<a id="caddy-startskript"></a>
- **Caddys Startskript als Datei (Dezember 2026):** `compose.yaml` hängt
  `caddy-entrypoint.sh` neben dem `Caddyfile` ein; `compose.yaml`,
  `Caddyfile` und `caddy-entrypoint.sh` nur zusammen ersetzen (`git pull` tut
  das). Eine eigene Compose-Datei mit dem früheren eingebetteten Skript läuft
  unverändert weiter. Caddy startet erst, wenn `app` gesund ist (vorher 502).
<a id="secrets-ordner"></a>
- **Betriebsnamen englisch (Dezember 2026):** Ordner `./geheimnisse` →
  `./secrets`, Volume-Schlüssel `ca-wurzel` → `ca-root`, Dateien der eigenen CA
  `caddy/ca/zwischen*` → `intermediate*`. Beim Betreiber wird nichts
  umbenannt: Gibt es nur `./geheimnisse`, trägt `sh scripts/ops/check-image.sh`
  (wie bei jedem Update) `SECRETS_DIR=./geheimnisse` in `.env` ein, das Log
  sagt es. Wer selbst baut und `check-image.sh` nicht aufruft, ruft einmal
  `sh scripts/ops/setup-secrets.sh` oder setzt die Zeile selbst — sonst bricht
  `docker compose up` mit „bind source path does not exist: …/secrets/…“ ab.
  Liegen beide Ordner da, bricht das Skript ab, bis einer weg ist. Das
  Docker-Volume heisst weiter `<Projekt>_ca-wurzel` (`name:` in
  `compose.yaml`); eine CA mit `zwischen.key` signiert weiter, und
  `setup-ca.sh` legt die alten Namen als harte Links an. Eine eigene
  Compose-Datei mit den alten Namen läuft unverändert weiter
  ([Alte Namen](COMPOSE.de.md#alte-namen)).
<a id="dienste-englisch"></a>
- **Dienste englisch benannt (Dezember 2026):** `schluessel` → `keys`,
  `daten-rechte` → `data-permissions`, `caddy-rechte` → `caddy-permissions`,
  `db-rolle` → `db-roles`. `docker compose up -d` genügt; Daten, Ordner, Volumes
  und `.env` bleiben. Die beendeten Container mit den alten Namen laufen nicht
  und stören nicht; weg mit `docker rm brickinventory-schluessel
  brickinventory-daten-rechte brickinventory-caddy-rechte brickinventory-db-rolle`. Eigene Override-Dateien und Skripte, die die alten Namen nennen,
  laden weiter, wirken dort aber nicht mehr: auf die neuen Namen umstellen
  ([Alte Namen](COMPOSE.de.md#alte-namen)).
<a id="stichtag-0050"></a>
- **Stichtag Migration 0050.** Eine Datenbank älter als
  `0050-teilezaehler-nur-bestehende-konten.sql` startet nicht. Zuerst auf eine
  Fassung vor dem Entfernen der Startstufen aktualisieren (etwa `main` bei
  `a529cb3`), einmal starten, bis „schema up to date“ im Log steht, dann auf
  diese. Stand: `docker compose exec postgres psql -U brickinventory -c
  "SELECT max(name) FROM schema_migrations"`. Die Dateien 0001–0049 sind seit 1.0.0
  in `db/base.sql` gefaltet und nicht mehr im Baum; eine Datenbank, die sie einzeln
  eingespielt hat, startet weiter (ihre Prüfsummen stehen in `db/foldedMigrations.ts`).
- **Migration 0105/0106:** Set-Stammdaten nur aus `rb_sets`; Geräteschlüssel nur
  mit Android Key Attestation — alte App-Geräte koppeln neu.
- **`./data` und Image ohne root:** ein eigener Dienst `daten-rechte` richtet
  `./data` ein; `BRICKINV_CHOWN=never` verlangt, dass die Einhängung `brickinv`
  gehört.
- **Migrationsrolle getrennt** ([Migrationsrolle](#migrationsrolle)):
  `sh scripts/ops/separate-roles.sh`.
- **Caddy als signiertes Image** ([Images](#image-digest)): `CADDY_IMAGE` in `.env`.
- **Systemrolle (0112)** und **Web-Systemrolle (0119)**: neue Passwortdateien,
  von `check-image.sh` angelegt; wer selbst baut, ruft `setup-secrets.sh`.
- **`UPSTREAM_PROXY` Pflicht**; Proxy-Netze nur klein oder bestätigt
  ([Proxy](#vorgelagerter-proxy)).
<a id="runde-25"></a>
- **Rechte der Laufzeitrolle (0114–0118, 0121–0123):** Passwort-Hashes,
  Sitzungen, Schreiben in `users`, `global_settings` und Verwaltungsprotokoll nur
  über die Systemrolle. Eigene Werkzeuge mit der Laufzeitrolle stellen um; ohne
  Docker einmal `postgres/app-role.sh`.
- **`brickinv` fest UID 101 / GID 102:** gehört `./data` einer anderen UID und
  kann root im Container sie nicht ändern (NFS, SMB/CIFS), einmal auf dem Host
  `chown -R 101:102` ([Eigentümer der Daten](#eigentuemer-der-daten)).
- **Schema, Vertrag, Umgebungsvariablen englisch (0124, 0127):** alte
  Variablennamen nimmt die Konfiguration noch an und meldet sie als umbenannt.
- **API v1 entfernt (0143):** nur noch `/api/v2`; eigene Skripte und
  Caddyfile-Regeln umstellen. Server und App zusammen aktualisieren.
- **Step-up:** E-Mail, Passwort, zweiter Faktor und Konto löschen verlangen
  einen frischen Beweis; ältere Apps bekommen 400.
- **HSTS:** `includeSubDomains` nur mit `HSTS_INCLUDE_SUBDOMAINS=1`, `preload` nur mit
  `HSTS_PRELOAD=1` (empfohlen für eine öffentliche eigene Domain, verlangt beide).
<a id="englische-namen"></a>
- **Alle Einstellungen in `.env`, englische Namen:** `compose.yaml` reicht jede
  Einstellung aus `.env` an die Dienste weiter (vollständige Liste in
  `.env.example`), auch die Ordner: `APP_DATA_DIR`, `PG_DATA_DIR`, `SECRETS_DIR`,
  `DATA_KEY_DIR`, `CADDY_DIR`. Wer `compose.yaml` bisher für Pfade oder
  Einstellungen angepasst hat, trägt sie jetzt in `.env` ein und nimmt
  `compose.yaml` unverändert. **`compose.yaml` und `Caddyfile` nur zusammen
  ersetzen** (`git pull` tut das): Caddy liest jetzt `UPSTREAM_PROXY`,
  `BRICK_TLS_ISSUER`, `BRICK_TLS_OPTIONS` und `BRICK_OWN_CA`. Neue Namen, die
  alten gelten weiter: `UPSTREAM_PROXY` (`VORGELAGERTER_PROXY`, Wert `none`
  statt `keiner`), `CA_WITHOUT_NAME_CONSTRAINTS=yes` (`CA_OHNE_NAMENSBESCHRAENKUNG=ja`),
  `BRICK_TLS=internal` (`intern`), `SECRETS_DIR` (`GEHEIMNIS_ORDNER`),
  `PG_DATA_DIR` (`PGDATEN_ORDNER`), `ENV_FILE` (`ENV_DATEI`), für die Skripte
  `BACKUP_AGE_RECIPIENTS(_FILE)`, `BACKUP_PLAINTEXT=yes`, `BACKUP_AGE_IDENTITY`,
  `./backup-recipients.txt`, `CA_DIR`, `ROOT_KEY_TARGET`, `RENEW=1`. Die
  Skripte lesen ihre Einstellungen jetzt auch aus `.env`. Ein `APP_DATA_DIR`,
  das nicht `data` heisst, braucht für Sicherung und Wiederherstellung GNU tar;
  das Archiv enthält weiterhin `data/`, alte Sicherungen bleiben einspielbar.
  Neu für einen eigenen Proxy statt Caddy: `CADDY_ENABLED=0`,
  `BRICK_NETWORK_NAME`, `BRICK_SUBNET`, `PROXY_IP` (README.md, „Eigener Proxy
  statt Caddy“). `UPSTREAM_PROXY` prüft jetzt Caddys Startskript statt
  `docker compose`: Fehlt es, startet Caddy nicht und sagt im Log, was fehlt.
- **Diese Fassung:**
  - **Mail bei Anmeldung von einem neuen Gerät (0151):** Die Datenbank legt für
    jede neue Browser-Sitzung und jedes neue App-Token eine Meldung an; der Dienst
    `jobs` schickt sie (Auftrag `sign_in_notices`, alle zwei Minuten). Nichts zu
    tun mit Docker: `db-grants` vergibt die Rechte nach der Migration. Ohne Docker
    `postgres/app-role.sh` nach der Migration ausführen. Bestehende Konten gelten
    als schon angemeldet: Die erste Anmeldung jedes Browsers nach dem Update meldet
    eine Mail (danach kennt die Datenbank sein Geräte-Cookie). Ohne Mailserver steht
    die Meldung im Verwaltungsprotokoll (`new_device_unmailed`). Eigene Werkzeuge,
    die als Laufzeit- oder Systemrolle `known_devices` oder `sign_in_notices`
    schreiben wollen, dürfen das nicht; ein ersetztes Token lässt sich nicht mehr
    zurückverlängern. Prüfen:

    ```bash
    docker compose exec postgres psql -U brickinventory -d brickinventory -c \
      "SELECT r, has_table_privilege(r, 'sign_in_notices', 'DELETE') AS loeschen, has_function_privilege(r, 'confirm_known_device(text,text)', 'EXECUTE') AS geraet FROM unnest(ARRAY['brickinventory_app', 'brickinventory_system_web', 'brickinventory_system']) r"
    ```

    Erwartet: `loeschen` überall `f`, `geraet` nur bei den beiden Systemrollen `t`.
  - **Datenbank weist das Konto nach (0150), neue Jobs-Rolle**
    ([Jobs-Rolle](#jobsrolle)): Vor dem Update `sh scripts/ops/check-image.sh`
    (legt `./secrets/db_jobs_password` an; wer selbst baut:
    `sh scripts/ops/setup-secrets.sh`), dann `docker compose up -d`. Wer
    `compose.yaml` angepasst hat, übernimmt für `postgres` und `db-rolle`
    `DB_JOBS_PASSWORD_FILE` samt Secret `db_jobs_password` und für `jobs`
    `PGUSER: brickinventory_jobs` mit `PGPASSWORD_FILE:
    /run/secrets/db_jobs_password`; sonst startet `jobs` nicht. Ohne Docker:
    `postgres/app-role.sh` mit `DB_JOBS_PASSWORD`, Jobs-Prozess als
    `brickinventory_jobs`. Eigene Werkzeuge, die als Laufzeitrolle
    `set_config('app.account', …)` setzen, sehen keine Kontozeilen mehr; sie
    nehmen die Systemrolle oder die Eigentümerin. Die Laufzeitrolle
    `brickinventory_app` legt keine temporären Tabellen mehr an.
  - **Eigenes PostgreSQL-Image** ([PostgreSQL-Image](#postgres-image)):
    `compose.yaml` verlangt `POSTGRES_IMAGE` und startet ohne nicht. Einmal
    `sh scripts/ops/check-image.sh` ausführen, dann `docker compose up -d`. Der
    Daten-Ordner `./pgdata18` bleibt; die Einhängung von
    `./postgres/app-role.sh` entfällt, das Skript kommt aus dem Image. Wer
    `compose.yaml` angepasst hat, übernimmt `POSTGRES_IMAGE`, `build:` und den
    neuen Dienst `db-grants`. Selbst gebaut: `POSTGRES_IMAGE=brickinventory-postgres:lokal`.
  - **Rechte nach den Migrationen** ([db-grants](#rechte-nach-migration)): Ohne
    Docker `postgres/app-role.sh` nach `node dist/startup/migrate.js` noch einmal
    ausführen, sonst startet die App nicht. Eigene Werkzeuge mit der
    Laufzeitrolle lesen `email_revert_*` in `users` nicht mehr (wie seit 0140
    vorgesehen; das Skript gab die Spalten bisher bei jedem Lauf zurück).
  - Die JSON-Protokollzeile heisst jetzt `time`, `level`, `message`, `pid`,
    `rid`, `context` (bisher `zeit`, `stufe`, `kontext`). Log-Werkzeuge und
    Filter, die die alten Schlüssel lesen, umstellen.
  - Der Server hält `Idempotency-Key`s 72 statt 24 Stunden, länger als die
    App wiederholt (`shared/idempotency.json`). Nichts zu tun.
  - **Datenschlüssel in `./keys/data-key`** statt `./schluessel/datenschluessel`
    ([Schlüsselordner](#schluessel-ordner)): vor dem Start `mv schluessel keys`
    oder `DATA_KEY_DIR=./schluessel` in `.env`. Ein eigenes compose-File mit
    `/app/schluessel` und ausdrücklichem `DATA_KEY_FILE` läuft unverändert.
