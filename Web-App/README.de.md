# BrickInventory Manager — Web-App

*Deutsch · [English](README.md)*

Der Server und die Web-Oberfläche. Was die App kann, wie das Repository
aufgebaut ist und den Schnellstart beschreibt das
[README im Wurzelordner](../README.de.md); hier steht der Betrieb im Einzelnen:
Compose, HTTPS, Variablen, Sicherung, Entwicklung und Tests. Wo was im Code
hingehört: [`docs/architecture.md`](docs/architecture.de.md); der Weg einer ersten Änderung:
[`docs/first-change.md`](docs/first-change.de.md).

## Docker (empfohlen)

Was jeder Dienst in `compose.yaml` tut und warum: [`docs/ops/COMPOSE.md`](docs/ops/COMPOSE.de.md).

Im Ordner mit `compose.yaml`, Schritt für Schritt:

```bash
cp .env.example .env
echo BRICK_HOST=nas.example.lan >> .env   # Name oder IP-Adresse des Servers
echo UPSTREAM_PROXY=none >> .env         # oder die Adresse eines Proxys davor (README, „Proxy vor Caddy“)
sh scripts/ops/setup-secrets.sh      # Sitzungsgeheimnis und DB-Passwörter nach ./secrets/, dazu der Datenschlüssel
sudo sh scripts/ops/setup-ca.sh          # eigene CA, die nur für BRICK_HOST gilt (siehe unten)
sh scripts/ops/check-image.sh               # Signatur prüfen, Image als Digest in .env, pull
docker compose up -d
docker compose exec app cat /app/keys/start-password/admin.txt   # Erstpasswort von admin
```

Danach unter `https://<BRICK_HOST>` (Port 80 leitet auf HTTPS um). Was dabei
entsteht und warum:

1. **`.env`** braucht `BRICK_HOST`: den Namen oder die IP-Adresse, unter
   der Geräte den Server erreichen (für Passkeys ein Name), und
   `UPSTREAM_PROXY`: `none` oder die Adresse eines Proxys vor Caddy
   (Abschnitt „Proxy vor Caddy“). Alle anderen Variablen haben Vorgaben
   (`.env.example`).
2. **`./secrets/`** (Ordner 700) hält Sitzungsgeheimnis und Passwörter als
   Dateien; `compose.yaml` hängt sie als Docker-Secrets unter `/run/secrets/`
   ein, `docker inspect` zeigt sie so nicht. In `.env` gehören sie nicht.
3. **`./caddy/ca/`** hält die eigene CA (Abschnitt unten). Ohne sie startet
   Caddy nur mit `BRICK_TLS=acme` (öffentlicher Name, Let's Encrypt) oder dem
   ausdrücklichen Schalter `CA_WITHOUT_NAME_CONSTRAINTS=yes` ([UPGRADE.md#ca-einrichten](docs/ops/UPGRADE.de.md#ca-einrichten)). Die App selbst veröffentlicht keinen Port.
4. **Das Image** `addict85/brickinventory` gilt für `app`, `jobs`, `keys`,
   `data-permissions` und `migration`. `scripts/ops/check-image.sh` prüft mit `cosign verify` die
   Signatur des Tags (`BRICK_TAG`, Vorgabe `latest`), trägt den geprüften
   Digest als `BRICK_IMAGE` in `.env` ein und zieht ihn; ohne `BRICK_IMAGE`
   startet compose nicht. Dazu nimmt es cosign, falls installiert, sonst dessen Container-Image ([UPGRADE.md#image-digest](docs/ops/UPGRADE.de.md#image-digest)). Ebenso prüft es `addict85/brickinventory-caddy` und trägt
   es als `CADDY_IMAGE` ein ([UPGRADE.md#caddy-image](docs/ops/UPGRADE.de.md#caddy-image)), dazu `addict85/brickinventory-postgres`
   (PostgreSQL mit dem Rollenskript) als `POSTGRES_IMAGE`. Wer selbst baut, setzt
   `BRICK_IMAGE=brickinventory:lokal`, `CADDY_IMAGE=brickinventory-caddy:lokal`
   und `POSTGRES_IMAGE=brickinventory-postgres:lokal` und nimmt
   `docker compose up -d --build`.
5. **Das Konto `admin`** bekommt beim allerersten Start ein Zufallspasswort in
   `keys/start-password/admin.txt` (nur für den Dienst lesbar und neben dem Datenschlüssel,
   also nie in der Sicherung von `data/`; der letzte Befehl oben zeigt es), das bei der
   ersten Anmeldung geändert werden muss; danach verschwindet die Datei. Den ersten Start macht der Dienst `migration`; sein Protokoll
   (`docker compose logs migration`) nennt nur den Pfad, nicht das Passwort.

**Update:** zuerst [`UPGRADE.md`](docs/ops/UPGRADE.de.md#update) lesen; es holt die Dateien der neuen Fassung, dann die
Images. **Alles entfernen:** [`UNINSTALL.md`](docs/ops/UNINSTALL.de.md).

### HTTPS mit eigener CA (Caddy)

Vor der App steht Caddy (`compose.yaml`, `Caddyfile`). Er macht TLS mit einer
eigenen, lokalen CA (`tls internal`) für `BRICK_HOST` und leitet an die App
weiter; die App selbst veröffentlicht keinen Port mehr. Caddy kommt aus
`Dockerfile.caddy` (offizielle Basis per Digest, Go-Module nachgezogen),
gebaut und signiert wie das App-Image (`CADDY_IMAGE`,
[UPGRADE.md#caddy-image](docs/ops/UPGRADE.de.md#caddy-image)); selbst gebaut dauert es einige Minuten. Die CA liegt unter
`./caddy/data/` — mitsichern. Der App-Container sieht davon nur das öffentliche
Wurzelzertifikat (Volume `ca-root`), nie den Schlüssel der CA.

Damit Browser und Telefone dem Zertifikat vertrauen, kommt das
**Wurzelzertifikat** einmal auf jedes Gerät: Es liegt unter
`https://<BRICK_HOST>/ca.crt`, nur über HTTPS: Die Zertifikatswarnung des
Browsers einmal bestätigen. Weil das Gerät dieser Verbindung noch nicht traut,
kann die Datei unterwegs ausgetauscht sein; **vor dem Installieren den
SHA-256-Fingerabdruck auf dem Gerät mit dem auf dem Server vergleichen**
(`docker compose logs caddy | grep Fingerabdruck` oder die Ausgabe von
`scripts/ops/setup-ca.sh`). Er steht auch in den Einstellungen unter „Sicherheit“; die
Android-App braucht das nicht: Sie pinnt den Fingerabdruck aus dem QR-Code und
vertraut der Wurzel ohne systemweite Installation. Schritt für
Schritt: `UPGRADE.md#wurzelzertifikat`.

**Das Risiko der Wurzel und die beschränkte CA.** Ein installiertes
Wurzelzertifikat gilt auf dem Gerät für jede Adresse, die es nicht
ausdrücklich ausschliesst. Caddys eigene CA schliesst nichts aus: Wer ihren
Schlüssel aus `./caddy/data/` oder einer Sicherung davon bekommt, stellt
Zertifikate für Bank und Mail aus, denen jedes Gerät mit dieser Wurzel
traut. Deshalb vor dem ersten Start `sudo sh scripts/ops/setup-ca.sh`: Es legt
unter `./caddy/ca/` eine Wurzel an, die nur für `BRICK_HOST` gilt (Name
Constraints; bei einem Namen sind IP-Adressen ganz ausgeschlossen), und eine
Zwischenstelle (rund zehn Jahre), mit der Caddy signiert. Den Schlüssel der
Wurzel verwirft das Skript; wer ihn behalten will, gibt mit
`sudo ROOT_KEY_TARGET=/media/usb/wurzel.key sh scripts/ops/setup-ca.sh` einen Ort ausserhalb des Servers
an. Auf dem Server liegt dann nur der Schlüssel der Zwischenstelle
(`./caddy/ca/intermediate.key`, wie ein Passwort behandeln); auch er taugt nur
für `BRICK_HOST`. Ohne `./caddy/ca/` startet Caddy nicht — ausser mit
`BRICK_TLS=acme` (ein öffentlicher Name, Zertifikat von Let's Encrypt, keine
eigene Wurzel auf den Geräten) oder ausdrücklich mit
`CA_WITHOUT_NAME_CONSTRAINTS=yes` (Caddys unbeschränkte CA). Umstieg einer bestehenden Installation:
[UPGRADE.md#ca-einrichten](docs/ops/UPGRADE.de.md#ca-einrichten).

### Proxy vor Caddy

Die Kette ist **Client → (eigener Proxy) → Caddy → App**. Die App glaubt
`X-Forwarded-For` nur Caddy (`TRUST_PROXY`, feste Adresse `172.28.73.10`);
Caddy gibt ihr genau eine Adresse weiter: die des Clients, wie er sie sieht.
Steht davor ein weiterer Proxy, etwa **Nginx Proxy Manager**, sieht Caddy
ohne weitere Angabe nur dessen Adresse. Dann teilen sich alle Clients eine
Adresse: Fehlversuche eines Fremden sperren alle aus, Registrierung und
„Passwort vergessen“ sind für alle zusammen gedrosselt.

Deshalb ist `UPSTREAM_PROXY` in `.env` eine Pflichtangabe; ohne sie
startet Caddy nicht und sagt, was fehlt. Zwei Möglichkeiten:

```
UPSTREAM_PROXY=none            # Caddy ist direkt erreichbar (Ports 80/443)
UPSTREAM_PROXY=172.28.73.20    # Adresse des Proxys davor, wie Caddy sie sieht
```

Mehrere Adressen stehen durch Leerzeichen getrennt. Mit einer Adresse glaubt Caddy nur ihm `X-Forwarded-For` und liest es von rechts; ein
Client kann sich keine Adresse voranstellen. `TRUST_PROXY` bleibt, wie es ist.
Am sichersten hängt der Proxy mit fester Adresse im Netz `brickinventory-net`
(`ipv4_address`, wie Caddy) und leitet an `https://caddy:443` weiter. Läuft er
auf einem anderen Rechner, dessen feste LAN-Adresse. **Nie** das
Docker-Gateway (`172.x.0.1`) oder ein ganzes Netz eintragen: Über das Gateway
kommen auch Clients selbst herein und könnten sich jede Adresse geben. Netze
über 8 Adressen (weiter als `/29`, IPv6 `/120`) nimmt Caddy nur mit
`PROXY_NETWORK_CONFIRMED=1` in `.env`. Der
Proxy muss `X-Forwarded-For` setzen (bei Nginx Proxy Manager die Vorgabe).

Kommen über eine Stunde und mindestens 300 Anfragen alle mit derselben
Client-Adresse an, meldet die App im Protokoll `[sicherheit] Seit … Minuten
kommen alle … Anfragen … mit derselben Client-Adresse` — meist genau dieser Fall
(etwa `none` eingetragen, obwohl ein Proxy davor steht). Verwalter sehen
denselben Hinweis unter **Hintergrundarbeiten**. Wer sich von einem Gerät schon
angemeldet hat, wird von Fehlversuchen Fremder über dieselbe Adresse nicht
ausgesperrt.

<a id="eigener-proxy"></a>
### Eigener Proxy statt Caddy

Übernimmt ein eigener Proxy (Nginx Proxy Manager, Traefik …) das HTTPS, braucht es
Caddy nicht. Alles steht in `.env`; `compose.yaml` bleibt unverändert:

```
CADDY_ENABLED=0                        # Caddy und caddy-permissions starten nicht
BRICK_NETWORK_NAME=brickinventory-net  # fester Netzname, dem der Proxy beitritt
PROXY_IP=172.28.73.10                  # feste Adresse des Proxys in diesem Netz
APP_BASE_URL=https://lego.example.org  # die Adresse, unter der der Proxy die App ausliefert
```

Der Proxy tritt dem Netz mit genau dieser Adresse bei und leitet an
`http://app-brickinventory:3000` weiter; er muss `X-Forwarded-For` und
`X-Forwarded-Proto` setzen (bei Nginx Proxy Manager die Vorgabe). Die App glaubt
nur dieser Adresse (`TRUST_PROXY` folgt `PROXY_IP`). In der Compose-Datei des Proxys:

```yaml
services:
  web-proxy:
    networks:
      brickinventory-net:
        ipv4_address: 172.28.73.10
networks:
  brickinventory-net:
    external: true
```

Läuft der Proxy im selben Compose-Projekt, entfällt der Block `networks:` unten.
Überschneidet sich der Bereich `172.28.73.0/24` mit einem anderen Netz, setzt
`BRICK_SUBNET` einen anderen und `PROXY_IP` eine Adresse darin. Ohne Caddy gibt es
keine eigene CA und kein `/ca.crt`; das Zertifikat kommt vom Proxy.

### Ohne HTTPS (bewusste Ausnahme)

Wer ohne TLS betreiben will (etwa zum Ausprobieren auf `localhost`), veröffentlicht den Port der App in einer
eigenen Datei `compose.override.yaml` neben `compose.yaml` (Compose liest beide, das Original bleibt unverändert):

```yaml
services:
  app:
    ports:
      - "127.0.0.1:3000:3000"
```

und setzt in `.env`
`COOKIE_SECURE=0`, `PROTECTION_OFF_CONFIRMED=COOKIE_SECURE` und
`APP_BASE_URL=http://…`. Ohne die Bestätigung verweigert der Betrieb den Start;
mit ihr nennt jeder Start die Ausnahme im Protokoll (UPGRADE.md#schutz-aus).
Wer zusätzlich HSTS abschaltet (`HSTS_MAX_AGE=0`), nennt auch `HSTS_MAX_AGE`.
Passwort, Sitzung und App-Token gehen dann lesbar durchs Netz; Passkeys gibt es
dann nicht. Browser erreichen den Server dann nur unter dem Namen aus
`APP_BASE_URL` (oder `localhost`); ein anderer Name oder die blosse IP-Adresse
bekommt 421 (UPGRADE.md#startpruefungen).

### Pfade anpassen

In `.env`; `compose.yaml` muss man nie anpassen:

```bash
APP_DATA_DIR=/mnt/data          # eigener Datenpfad — enthält auch alle Bilder
PG_DATA_DIR=/mnt/pgdata18       # Datenbank
```

Auch die anderen Ordner haben Variablen (`CADDY_DIR`, `SECRETS_DIR`, `DATA_KEY_DIR`; `.env.example`). Bestehende
Dateien vor dem nächsten Start dorthin verschieben.

Bilder brauchen **kein eigenes Volume**: Sie liegen unter `data/images/`
(Sets in `data/images/sets/`, Teile in `data/images/parts/`, Minifiguren in
`data/images/minifigs/`), Vorschaubilder
jeweils daneben: `<name>_thumb.jpg` (200 px, JPEG oder PNG, für ältere Apps und als
Rückfall) sowie `<name>_thumb.webp` und `<name>_thumb-400.webp` (200 und 400 px, die
der Browser je nach Bildschirm wählt). Fehlende WebP-Fassungen erzeugt der Server beim
ersten Abruf nach. Ein Backup von `data/` erfasst damit alles.

### Datenbankpasswörter
`scripts/ops/setup-secrets.sh` legt in `./secrets/` je eine Datei an:
`db_password` (Superuser `brickinventory`, nur `postgres`, `db-roles` und `db-grants`),
`db_app_password` (Laufzeitrolle `brickinventory_app`, mit der sich die App
verbindet: nur Zeilen lesen und schreiben, und Kontozeilen nur mit der Sitzung
oder dem Token des Kontos), `db_jobs_password` (Jobs-Rolle
`brickinventory_jobs`, nur im Dienst `jobs`: wie die Laufzeitrolle, darf aber
Aufträge im Namen eines Kontos ausführen), `db_migration_password`
(Migrationsrolle `brickinventory_migration`, Eigentümerin von Datenbank und
Tabellen, nur im Dienst `migration`), `db_system_password` (Systemrolle
`brickinventory_system`: dieselben Rechte wie die Laufzeitrolle, aber am
Zeilenschutz vorbei; kein Dienst nutzt sie, nur Reparaturen mit `psql`),
`db_system_web_password` (Web-Systemrolle für Anmeldung und Verwaltung im Dienst
`app`), `db_system_jobs_password` (Jobs-Systemrolle für Arbeit über Konten hinweg
im Dienst `jobs`, ohne `BYPASSRLS`), `session_secret` und das der Leserolle.
Vorhandene Dateien bleiben; fehlende übernimmt es aus einer alten `.env`
(`DB_PASSWORD`, `DB_APP_PASSWORD`, `SESSION_SECRET`) oder
erzeugt sie zufällig. Eine **bestehende** Datenbank behält ihr Passwort aus dem
ersten Start: Liegt `./pgdata18` schon da und steht kein `DB_PASSWORD` in
`.env`, bricht das Skript ab, statt ein unpassendes zu erzeugen. `db-roles`
setzt die Passwörter von Laufzeit-, Jobs-, System- und Migrationsrolle bei jedem
`docker compose up` neu; zum Wechseln genügt es, die Datei zu ersetzen.

Läuft die Datenbank noch mit dem alten Beispielpasswort `brickinventory_secret`,
verweigert der Server in Produktion den Start. Ändern: `docker compose exec
postgres psql -U brickinventory -c "ALTER USER brickinventory PASSWORD
'neues-passwort'"`, dann den Wert in `secrets/db_password` schreiben
(`printf %s 'neues-passwort' > secrets/db_password`) und `docker compose up
-d` ausführen.

### Web- und Job-Prozess
`compose.yaml` startet zwei Dienste aus demselben Bau: `app` (`ROLE: web`)
beantwortet Anfragen, `jobs` (`ROLE: jobs`) arbeitet die Hintergrundarbeit
ab — Preise, Anleitungen, Bilder, PDF, Importe, Katalogabgleich, Aufräumen.
Alles davon steht als Auftrag in der Tabelle `jobs`, auch die Zeitpläne;
„Monitoring → Hintergrundarbeiten“ zeigt sie samt Fehlern und lässt sie
abbrechen, wiederholen oder vorziehen. Ohne `ROLE` (oder mit `ROLE=both`)
übernähme ein Prozess beides; im Betrieb verweigert der Start das, denn derselbe
Prozess beantwortete Anfragen und hielte Jobs- und Systemrolle der Datenbank. Wer
bewusst einen einzigen Prozess betreibt (`npm start`), setzt
`ROLE_COMBINED_CONFIRMED=1`. Eine eigene Compose-Datei mit getrennten Diensten setzt
`ROLE: web` beim Web-Dienst und `ROLE: jobs` beim Job-Dienst. `npm run dev` startet
kombiniert ohne Bestätigung. Ein Update von einer Fassung mit
Cluster beschreibt UPGRADE.md#mehrere-web-prozesse.

Mehrere `app`-Prozesse auf derselben Datenbank sind erlaubt (etwa
`docker compose up --scale app=2` hinter einem Lastverteiler): Anfragebudget,
PDF-Tickets und Anmeldebremsen zählen in PostgreSQL, Zwischenspeicher leeren
sich über `LISTEN/NOTIFY` in allen Prozessen (UPGRADE.md#mehrere-web-prozesse).

### Metriken und Protokoll
Jeder Prozess zählt im Prometheus-Textformat: HTTP-Antworten je Routenmuster
und Status samt Dauer (`http_requests_total`, `http_request_duration_seconds`),
Auftragsläufe und Warteschlange (`jobs_runs_total`, `job_duration_seconds`,
`jobs_queue`, `jobs_heartbeat_age_seconds`), Verbindungspools
(`db_pool_connections`) und Abrufe bei Rebrickable, BrickLink, Brick Owl, Brickset, EZB …
(`external_requests_total`, `external_request_duration_seconds`). Namen, Arten und Labels: [`docs/ops/METRICS.md`](docs/ops/METRICS.de.md).

- `app` liefert sie unter `/metrics`. Caddy gibt den Pfad nicht nach aussen
  (404). Ohne `METRICS_TOKEN` antwortet er nur einem Aufruf vom selben Rechner
  ohne Proxy, mit Token nur mit `Authorization: Bearer <Token>` – so fragt ein
  Prometheus im Docker-Netz `http://app:3000/metrics` ab.
- `jobs` hat keinen HTTP-Server; mit `METRICS_PORT` (z. B. 9464) öffnet er nur
  `/metrics` darauf, mit denselben Regeln.

Das Protokoll ist eine JSON-Zeile je Meldung (`time`, `level`, `message`,
`pid`, `rid`, `context`) auf stdout/stderr, daneben in `app_logs` für
„Monitoring → Protokoll“. `rid` ist die Kennung der Anfrage: Caddy setzt
`X-Request-Id`, die App übernimmt sie (sonst eine eigene), schickt sie in jeder
Antwort zurück und nennt sie in Fehlerantworten als `request_id`. Ein
Zeilenumbruch in einer Meldung wird zu `⏎`: Eine Meldung bleibt ein Eintrag.

### DB-Pool-Grösse anpassen
Normalerweise **nicht nötig**: Ein Prozess hält über alle seine Verbindungspools zusammen
höchstens 15 Verbindungen (`DEFAULT_POOL` in `db/database.ts`). Er hat einen Pool je
Datenbankrolle, die er nutzt (Laufzeit-, System- und System-Web-Rolle; ohne eigene Rolle teilen
sie einen). Jede Systemrolle erhält davon einen Fünftel (mindestens 2), die Laufzeitrolle den
Rest (`poolShares()`): bei 15 und zwei Systemrollen 9 + 3 + 3. Mit `app` und `jobs` sind es
also höchstens 30 Verbindungen. Wer mehr oder weniger braucht, etwa bei einem kleinen
`max_connections`, setzt den Wert in `.env`; `compose.yaml` reicht ihn an `app` und `jobs`
weiter:
```bash
PG_POOL_MAX=40   # Höchstzahl je Prozess, über alle Pools
```

## Manuell starten (ohne Compose)

```bash
npm ci --ignore-scripts && npm rebuild esbuild   # exakt die Lockfile, Install-Skripte nur für esbuild
npm run build      # .ts → dist/, Oberfläche → dist/public/ (Seiten, Bündel, Kopien aus public/)
npm start          # → node dist/server.js, NODE_ENV=production
# → http://localhost:3000  (PostgreSQL muss separat laufen)
```

`npm start` verlangt wie im Betrieb `SESSION_SECRET` (mindestens 32 Zeichen),
`APP_BASE_URL` und eine Datenbank. Die Verbindung kommt aus `DATABASE_URL`
oder aus `PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD`, `PGDATABASE`; ohne beides
ist der Host `postgres`, den es nur im Compose-Netz gibt.

### Externe Datenbank
Eine Datenbank auf einem anderen Rechner (ein Hostname mit Punkt oder eine IP-Adresse ausser
Loopback) muss über TLS mit geprüftem Zertifikat erreicht werden. Sonst warnt der Start mit
`[database]`, und im Betrieb verweigert er den Start, ausser `PROTECTION_OFF_CONFIRMED` nennt
`PGSSLMODE`.
```bash
PGSSLMODE=verify-full          # oder ?sslmode=verify-full in DATABASE_URL
# Zertifikat einer eigenen CA: die Datei in der URL nennen …
DATABASE_URL='postgres://bim:geheim@db.example.net:5432/bim?sslmode=verify-full&sslrootcert=/etc/ssl/db-ca.pem'
# … oder ihr im ganzen Node-Prozess vertrauen
NODE_EXTRA_CA_CERTS=/etc/ssl/db-ca.pem
```
`verify-ca` gilt auch, prüft aber nur die CA, nicht den Hostnamen. Rollen und Rechte legt
`postgres/app-role.sh` an, einmal als Superuser gegen die externe Datenbank ausgeführt (siehe
«Datenbankpasswörter»).

## Lokal entwickeln

```bash
# PostgreSQL 18 lokal (eigene Installation oder ein Container mit veröffentlichtem Port)
export DATABASE_URL=postgres://bim:geheim@127.0.0.1:5432/bim
npm ci --ignore-scripts && npm rebuild esbuild
npm run dev        # baut das Bündel, startet den Server mit tsx watch (NODE_ENV=development)
# → http://localhost:3000, Konto `admin`: Passwort aus ADMIN_PASSWORD oder in keys/start-password/admin.txt
```

Ohne `npm run dev` geht es auch gebaut: `npm run build`, dann
`NODE_ENV=development node dist/server.js`. In der Entwicklung sind
`SESSION_SECRET` und `APP_BASE_URL` nicht Pflicht.

### Demo mit Beispieldaten

Für eine Prüfung oder Vorführung startet ein Befehl den Server mit drei fertigen Konten:

```bash
# Ein PostgreSQL-Benutzer, der Datenbanken anlegen darf, z. B.:
docker run -d --name bim-demo-pg -e POSTGRES_PASSWORD=demo -p 5432:5432 postgres:18-alpine
DEMO_DATABASE_URL=postgres://postgres:demo@127.0.0.1:5432/postgres npm run demo
# Optionen: npm run demo -- --port=3001 --keep
```

`scripts/ops/demo.js` legt die Datenbank `brickinventory_demo` neu an, führt die Migrationen
aus, baut `dist/` bei Bedarf und startet `dist/server.js` mit `NODE_ENV=development`. Auf der
Konsole stehen danach die Zugänge (alle mit dem Passwort `Demo-Passwort-2026`):

| Konto | Inhalt |
|---|---|
| `demo` | 300 erfundene Sets (Nummern 91xxx/92xxx) mit Kaufpreis, Lagerort und einem Jahr Preisverlauf |
| `leer` | leeres Konto (erster Eindruck, leere Zustände) |
| `admin` | Verwalter mit zweitem Faktor; TOTP-Geheimnis, `otpauth://`-Adresse und ein Wiederherstellungscode werden ausgegeben |

Ctrl+C beendet den Server und löscht die Datenbank (mit `--keep` bleibt sie). Statt
`DEMO_DATABASE_URL` genügt `TEST_DATABASE_URL`. Mit `NODE_ENV=production` verweigert das Skript
den Start. Ohne Internet melden Hintergrundläufe (Anleitungen, Wechselkurse) Abruffehler im
Log; die Oberfläche ist davon nicht betroffen.

## Entwickeln

```bash
npm run dev             # tsx watch, baut das Frontend-Bündel selbst
npm run typecheck       # Server; :frontend Oberfläche, :tests Tests
npm run lint            # Biome mit den Regeln in biome.json und biome/*.grit
npm run format:check    # Biome: nicht formatierte Dateien
npm run deps            # dependency-cruiser: Schichten und Importe (.dependency-cruiser.cjs)
npm test                # siehe „Tests“
npm run check-contract  # Vertrag gegen einen laufenden Server (BASE_URL), nur von Hand
```

Lint, Format und Typprüfungen sind ohne Befund grün, jeder Befund ist rot. Import-Kanten
zwischen Ansichten kennt `npm run deps` keine: Ansichten reden über `events.js` und
`view-hooks.js`, Geteiltes ist ein Baustein.

**Fassungen.** Massgeblich ist, was ausgeliefert und in der CI geprüft wird:

| | Image (`Dockerfile`, `compose.yaml`) | CI (`web-ci.yml`) | lokal |
|---|---|---|---|
| Node | 26 | 26 | `.nvmrc` nennt 26 (`nvm use`) |
| PostgreSQL | 18 | 18 (Dienst), `pg_dump` 18 | auch 16 läuft; `db-role-db` braucht `psql` ab 15, `backup-restore-db` ein `pg_dump` in der Hauptversion des Servers |

Ein lokaler Lauf mit einer älteren Fassung (etwa Node 22, PostgreSQL 16) ist
eine Plausibilisierung; ein Unterschied zwischen den Hauptversionen zeigt sich
erst in der CI. `.github/scripts/release-guard.js` hält Dockerfile, CI, `.nvmrc` und
`@types/node` auf derselben Node-Hauptversion.

**Versionsnummer.** `package.json` trägt die Nummer der letzten Fassung und `"private": true`: Das Paket wird nirgends
veröffentlicht, und die Fassung eines Baus kommt nicht von dort. `scripts/version.js` nimmt beim Bau
`APP_VERSION` (CI, Build-Argument im `Dockerfile`), sonst `git describe`, und schreibt sie nach
`dist/version.json`; der Server meldet diese.

Der Server liefert nur `dist/public/` aus, das Erzeugnis des Oberflächenbaus: die Seiten aus
`views/`, das Bündel `js/app.bundle.js` mit seinen Chunks und Kopien aller Dateien aus `public/`.
`public/` selbst ist nur Quelle. Nach Änderungen an `public/` (auch an CSS) oder `views/` muss
deshalb `npm run build:frontend` laufen. `dist/` liegt nicht in git: `npm run build`,
`npm run dev`, `npm test` und der Docker-Bau erzeugen es, und ein einzelner
`node --test test/<datei>` baut es selbst, wenn es fehlt oder älter als die Quellen ist.

## Sicherung

```bash
./scripts/ops/backup.sh            # pg_dump + data/ nach ./backups, mit age verschlüsselt
```
Sicherungen sind **immer verschlüsselt**: Die öffentlichen age-Schlüssel der
Empfänger stehen in `./backup-recipients.txt` (einer je Zeile); der private
Schlüssel liegt auf einem anderen Rechner und wird nur zum Wiederherstellen
gebraucht (`BACKUP_AGE_IDENTITY=… ./scripts/ops/restore.sh …`). Ohne Empfänger
sichert das Skript nichts, ausser mit ausdrücklichem `BACKUP_PLAINTEXT=yes`.
Einrichten: UPGRADE.md#backup-empfaenger.
Ein Dateikopie-Backup von `pgdata/` bei laufendem PostgreSQL ist **wertlos**.

**Regelmässig sichern** — der Server tut es nicht von selbst. Ein Eintrag in
der crontab des Rechners (`crontab -e`), täglich um 3:10 Uhr:
```
10 3 * * * cd /opt/brickinventory && ./scripts/ops/backup.sh >> backups/backup.log 2>&1
```
Ältere Sicherungen als `BACKUP_KEEP_DAYS` (Standard 30) räumt das Skript selbst weg.

**Das Wiederherstellen einmal ausprobieren**, solange nichts passiert ist —
eine Sicherung, die sich nicht einspielen lässt, merkt man sonst erst im
Ernstfall: `./scripts/ops/restore.sh <db_….sql.gz> <data_….tar.gz>` auf einer
Testinstallation (eigenes Verzeichnis, eigene `compose.yaml`), danach
anmelden und eine Sammlung durchsehen.

**Das Wiederherstellen meldet alle ab.** In der Sicherung stehen noch App-Tokens, Gastsitzungen, Einladungen und
angekündigte Übernahmen durch Verwalter, die seither widerrufen oder abgebrochen wurden; `restore.sh` beendet sie
alle beim Einspielen. Nur für einen reinen Umzug auf einen anderen Rechner, wenn dazwischen nichts passiert,
behält `--keep-access` als erstes Argument sie bei. Passwörter, zweite Faktoren, Passkeys, Rollen und Freigaben
sind wie am Tag der Sicherung, auch wo sie jemand seither geändert oder widerrufen hat; das Skript zählt das am
Ende auf. Nach einem Einbruch allen Konten neue Passwörter setzen.

Dump und `data/`-Archiv entstehen nacheinander, nicht im selben Augenblick.
Wer während der Sicherung ein Bild oder eine Anleitung hochlädt, findet nach
dem Wiederherstellen schlimmstenfalls eine Datei ohne Eintrag oder einen
Eintrag ohne Datei; die Sammlung selbst ist davon nicht betroffen. Nachts
gesichert, kommt das praktisch nicht vor.

**Sicherungen sind Geheimnisse.** API-Schlüssel, SMTP-Passwort,
Gutscheinnummern und -PINs und die Geheimnisse des zweiten Faktors liegen verschlüsselt im
Dump; der Schlüssel dazu steht in `keys/data-key` (Ordner `DATA_KEY_DIR`; ältere Installationen: `schluessel/datenschluessel` oder `data/.datenschluessel`, siehe UPGRADE.md#schluessel-ordner; oder in `DATA_KEY`).
**Diese Datei mitsichern, aber getrennt vom Dump** — ohne sie lassen sich die
Werte nach einer Wiederherstellung nicht mehr lesen und müssen neu eingegeben
werden; Konten mit zweitem Faktor kommen dann nicht mehr herein. `backup.sh`
lässt sie deshalb aus dem `data/`-Archiv weg und legt sie nur mit
`BACKUP_KEY_TARGET=/anderer/ort` (früher `BACKUP_SCHLUESSEL_ZIEL`) dort ab (etwa ein USB-Stick oder ein
anderes Laufwerk als das der Sicherungen); ohne die Angabe meldet es bei jedem
Lauf, dass der Schlüssel fehlt. `restore.sh` fragt nach, bevor es ohne
`keys/data-key` neu startet. Die Passwort-Hashes stehen trotzdem im Dump. `backup.sh` legt die Dateien deshalb nur für den
Besitzer lesbar an (`umask 077`) und warnt, wenn das Zielverzeichnis für
andere offen ist.

**`keys/` und `secrets/` gehören nicht in dieselbe Sicherung wie Dump und `data/`.**
Wer den ganzen Installationsordner sichert (rsync, NAS-Schnappschuss, Cloud-Ordner),
nimmt beide Ordner dort aus — etwa `rsync -a --exclude keys/ --exclude secrets/ …` —
und bewahrt den Datenschlüssel einmal getrennt auf (USB-Stick, Passwortmanager, Ausdruck
im Tresor). Sonst liegt in einer gestohlenen Sicherung neben den verschlüsselten Werten
auch der Schlüssel dazu. Der Datenschlüssel ist das Docker-Secret `data_key`
(UPGRADE.md#datenschluessel-secret): bei neuen Installationen `secrets/data_key`,
bei älteren `keys/data-key` (`DATA_KEY_SECRET_FILE` in `.env`).

### Automatische Kopie vor einem Update

Bringt ein Update neue Migrationen mit, kopiert der Server vorher alle
Tabellen mit Nutzerdaten (`users`, jede Tabelle mit `user_id` und jede mit Fremdschlüssel auf `users`, etwa die Haushaltsverknüpfungen) in ein
eigenes Schema `pre_migration_<Datum Uhrzeit>` (vor Dezember 2026: `vor_migration_…`) derselben Datenbank. Die drei
jüngsten bleiben, keine länger als 30 Tage; ein gelöschtes Konto verschwindet
auch aus ihnen, und `backup.sh` nimmt sie nicht mit. Das ersetzt `backup.sh` nicht — Katalog und Bilder fehlen
darin —, aber ein misslungenes Update lässt sich damit zurücknehmen:

```bash
docker compose exec postgres psql -U brickinventory -c '\dn *_migration_*'
# eine Tabelle zurückholen, z. B. die Set-Erfassungen:
docker compose exec postgres psql -U brickinventory -c "
  BEGIN;
  DELETE FROM set_acquisitions;
  INSERT INTO set_acquisitions SELECT * FROM pre_migration_20261027190312345.set_acquisitions;
  COMMIT;"
```

Hat die Migration Spalten der Tabelle geändert, im `INSERT` die Spalten
ausdrücklich nennen (`INSERT INTO t (a, b) SELECT a, b FROM …`).

## Manuell erfasste Teile löschen

Aufräumen nach einem schiefgegangenen Import — zwei Anweisungen, kein Skript:

```bash
docker exec -i db-brickinventory psql -U brickinventory -d brickinventory <<'SQL'
BEGIN;
-- 1. Die Kaufpreis-Erfassungen ZUERST. part_acquisitions hat keine Spalte
--    source; welche Erfassung zu einer MANUELL erfassten Position gehört,
--    sagt nur die Bestandszeile. Ist die zuerst weg, bleiben die Kaufpreise
--    liegen und zählen in den Finanzsummen weiter mit.
DELETE FROM part_acquisitions a
 WHERE EXISTS (SELECT 1 FROM parts p
                WHERE p.user_id = a.user_id AND p.part_number = a.part_number
                  AND COALESCE(p.color_id, 0) = COALESCE(a.color_id, 0)
                  AND p.source = 'manual'
                  AND p.part_number NOT IN ('31000', '31001'));
-- 2. Dann die Bestandszeilen. `source = 'manual'` ist die Eintrittskarte:
--    Teile AUS Sets hängen am Set und verschwinden mit ihm.
DELETE FROM parts
 WHERE source = 'manual' AND part_number NOT IN ('31000', '31001');
COMMIT;
SQL
```
Die Nummern in den beiden `NOT IN`-Listen **bleiben** stehen. Vorher
`./scripts/ops/backup.sh` — Löschen lässt sich nicht zurücknehmen; zum Nachsehen
`BEGIN;` … `ROLLBACK;` statt `COMMIT;` laufen lassen, die Zeilenzahlen kommen
trotzdem.

Nicht angetastet werden die Kataloge (`part_catalog`, `part_color_catalog`,
`bl_zuordnung`, Preis-Cache und -Verlauf): Sie gelten für alle Konten und für
Set-Teile, und jede Zeile darin hat einmal einen API-Abruf gekostet.

Ein Hinweis zum Vergleich: Die Anweisungen prüfen die **Rebrickable**-Nummer.
Auf der Kachel steht die BrickLink-Nummer, wenn sie abweicht — wer „31000" von
einer Kachel abliest, deren Teil intern `3002` heisst, muss `3002` eintragen
(`SELECT rb_id, bl_id FROM bl_zuordnung WHERE art='part'` zeigt die
Abweichungen).

## Datenbank ansehen

Ein Werkzeug im Browser gibt es nicht mehr (pgweb lief auf Debian 11 ohne
Pflege). Zum Nachsehen dient `psql` im Postgres-Container, am besten als
Leserolle `brickinventory_lesen`: nur `SELECT`, ohne Passwort-Hashes, Tokens,
Sitzungen, Schlüssel des zweiten Faktors und Einstellungswerte.

```bash
PGWEB=ja sh scripts/ops/setup-secrets.sh   # einmal: Passwort der Leserolle
docker compose up -d db-roles                    # setzt es
docker compose exec postgres psql -h 127.0.0.1 -U brickinventory_lesen -d brickinventory
```

Das Passwort steht in `./secrets/pgweb_db_password` (der Name stammt aus
der Zeit von pgweb). Was die Leserolle sieht, steht als Allowlist je Tabelle in
`postgres/app-role.sql` (`read_columns`). Reparaturen an Zeilen gehen mit
`psql` als `brickinventory_system` (die Laufzeitrolle sieht Kontozeilen nur mit
Sitzung oder Token des Kontos), am Schema nur als `brickinventory_migration`.

## Empfohlene Umgebungsvariablen

| Variable | Wirkung |
|---|---|
| `APP_BASE_URL` | Die Adresse, unter der der Server von **aussen** erreichbar ist (z. B. `https://lego.example.org`). Sie steckt in den Links der E-Mails und im **QR-Code zur Verknüpfung der App**. Ohne sie gehen **keine Links per Mail** hinaus (die Adresse wird nie aus dem Host-Header abgeleitet — ein gefälschter bekäme sonst den Reset-Link), Passwort-vergessen antwortet 503; der QR-Code wird **gar nicht erst erzeugt** — er trüge sonst die Adresse aus der Browserzeile, und die App fände den Server ausserhalb des Heimnetzes nie wieder. Ist sie gesetzt, antwortet die App nur unter diesem Namen (sonst 421; frei bleiben `localhost`, App-Token, `/ca.crt` und die Gesundheitspfade). |
| `ROLE_COMBINED_CONFIRMED` | Nur `1`: erlaubt im Betrieb einen Prozess mit `ROLE=both` (auch ohne `ROLE`), der Anfragen und Hintergrundarbeit zugleich übernimmt; ohne sie verweigert der Start mit `[start] ROLE=both`. `compose.yaml` trennt `web` und `jobs` und braucht sie nicht. |
| `SERVICE_WORKER` | Vorgabe `1`: Die installierte Web-App startet ohne Netz aus einer Kopie der Startseite (Service Worker `/sw.js`: Startseite und gestempelte Dateien; dazu die Listen der Sammlung Network-first als Kopie, damit eine offene App sie offline weiter zeigt — nie Tokens, Gutscheine, Einstellungen, Konten, Freigaben oder Bilder; die Kopie verschwindet bei jeder An- und Abmeldung). `0` ist der Notschalter: `/sw.js` liefert dann einen Worker, der seinen Speicher leert und sich abmeldet, und die Seite meldet einen installierten ab. |
| `APP_BASE_URL_MISSING_OK` | Nur `1`: Im Betrieb (`NODE_ENV=production`) startet der Web-Prozess ohne `APP_BASE_URL` sonst nicht, weil der Host-Filter fehlte. `compose.yaml` setzt `APP_BASE_URL` immer. |
| `TRUST_PROXY` | Wem der Server `X-Forwarded-For`/`-Proto` glaubt — nur **ausdrücklich genannten** Adressen. `compose.yaml` setzt die feste Adresse von Caddy (`172.28.73.10`). Ohne Angabe (ausserhalb von Compose) **nur Loopback** (`127.0.0.0/8`, `::1`). Steht ein Proxy davor, seine **feste** Adresse eintragen: im Compose-Netz `brickinventory-net` (`172.28.73.0/24`) z. B. `172.28.73.10` per `ipv4_address`, auf einem anderen Rechner z. B. `192.168.1.5`. Mehrere durch Komma; Netze nur bis 8 Adressen (IPv4 ab `/29`, IPv6 ab `/120`), weitere bis `/16` bzw. `/64` nur mit `PROXY_NETWORK_CONFIRMED=1` (gilt auch für `UPSTREAM_PROXY`). `false` schaltet es ganz ab. `docker`, `true` und Hop-Zahlen verweigern den Start: Damit könnte jeder Container oder Client im Netz seine Absenderadresse selbst angeben und die Anmeldesperre umgehen. |
| `UPSTREAM_PROXY` | Pflicht mit `compose.yaml`, nur für Caddy: `none` (Caddy direkt erreichbar, glaubt keinem `X-Forwarded-For`) oder die Adresse(n) eines Proxys **vor** Caddy (z. B. Nginx Proxy Manager), durch Leerzeichen getrennt. Siehe „Proxy vor Caddy“. |
| `UPLOAD_QUOTA_MB` | Wie viel Platz eigene Anleitungen (PDF/JPG/PNG) und Gutschein-PDFs zusammen je Konto belegen dürfen, in MB (Vorgabe `2048`). Der Inhalt jeder Datei wird geprüft; eine Datei, deren Inhalt nicht zum Typ passt, wird abgewiesen. |
| `DATA_KEY` | Schlüssel (32 Byte, Base64) für die verschlüsselten Geheimnisse in der Datenbank: `openssl rand -base64 32`. Geht `DATA_KEY_FILE` vor. |
| `DATA_KEY_FILE` | Datei mit dem Schlüssel, ausserhalb von `data/` (compose.yaml: `/app/keys/data-key`, Vorgabe `<APP_ROOT>/keys/data-key`). Fehlt sie, nimmt der Server dieselbe Datei unter ihrem alten Namen `datenschluessel` (mit Warnung); fehlt auch die, legt der erste Start sie an (nur für den Besitzer lesbar). |
| `DATA_KEY_DIR` | Nur `compose.yaml`: Ordner auf dem Rechner mit dem Datenschlüssel (Vorgabe `./keys`, im Container `/app/keys`). Ältere Installationen setzen `./schluessel` oder benennen den Ordner um (UPGRADE.md#schluessel-ordner). |
| `DATA_KEY_CREATE` | Nur `1`: Der Dienst `keys` legt einen neuen Schlüssel an, obwohl `./data` schon Daten enthält, und ein Server ohne diesen Dienst legt einen an, obwohl die Datenbank schon Geheimnisse hielt (sonst verweigert er den Start) — nur wenn der Schlüssel in `DATA_KEY` steht oder verloren ist. |
| `ADMIN_PASSWORD` | Passwort des beim ersten Start angelegten Admins (nur `npm start`; `compose.yaml` reicht es nicht durch). Sonst wird ein Zufallspasswort erzeugt und in `keys/start-password/admin.txt` (Rechte 0600) abgelegt; das Log nennt nur den Pfad, die Datei verschwindet mit dem ersten Passwortwechsel. |
| `SESSION_SECRET` | Pflicht in Produktion (der Start bricht sonst ab). Mit Docker als Datei: `SESSION_SECRET_FILE` (setzt `compose.yaml`). |
| `NODE_ENV` | Nur `development` und `test` lockern die Regeln (Startverbote, Superuser-Verbot, Fehlertexte, sicheres Cookie). **Ohne Angabe gelten die Regeln des Betriebs** wie mit `production`. |
| `PGSSLMODE` | TLS zur Datenbank. Liegt sie auf einem anderen Rechner (nicht `postgres`, nicht Loopback), `verify-full` setzen (oder `sslmode=verify-full` in `DATABASE_URL`); sonst warnt der Start mit `[database]` («Externe Datenbank»). |
| `DATA_KEY_ALT_FILE` | Nur während eines Schlüsselwechsels: der vorige Datenschlüssel (`scripts/ops/rotate-data-key.sh`, UPGRADE.md#datenschluessel-wechseln). |
| `MAIL_CONSOLE_WITH_TOKEN` | Ohne SMTP schreibt der Server jede Mail ins Log, den Link darin **ohne Token** — das Log sieht jeder Verwalter, und ein Rücksetz-Link ist ein Zugang zum Konto. Die Empfängeradresse steht dort maskiert (`m…@example.org`). `1` zeigt den vollständigen Link und die volle Adresse, etwa auf einem Entwicklungsrechner ohne Mailserver. Mit `NODE_ENV=production` verweigert der Server damit den Start. |
| `BRICK_HOST` | Name oder IP-Adresse des Servers für Caddy (Pflicht mit `compose.yaml`). Ohne `APP_BASE_URL` gilt `https://BRICK_HOST`. Passkeys brauchen einen Namen, keine IP-Adresse. |
| `CA_CERTIFICATE` | Pfad zum Wurzelzertifikat der internen CA (setzt `compose.yaml`). Daraus kommen `/ca.crt` und der Fingerabdruck `fp` im QR-Code. |
| `TOKEN_IDLE_DAYS` | Tage ohne Nutzung, nach denen ein Gerätezugang (Token) verfällt (Vorgabe `90`, mindestens `1`). Jede Nutzung schiebt die Frist nach; geschrieben wird höchstens einmal je Tag. Daneben endet jeder Zugang spätestens nach `TOKEN_MAX_DAYS`. |
| `REQUIRE_SECOND_FACTOR` | `all` (Vorgabe) oder `admins`: Wer nach der Anmeldung zuerst einen Code-Generator einrichten muss, bevor die Anwendung öffnet. Mit `all` gilt das für jedes Konto; ein Konto mit „Nur Passkey“ und mindestens einem Passkey ist ausgenommen. Mit `admins` nur für Verwalter; das startet im Betrieb nur mit `REQUIRE_SECOND_FACTOR` in `PROTECTION_OFF_CONFIRMED`. |
| `TOKEN_MAX_DAYS` | Höchstdauer eines Gerätezugangs ab der Anmeldung in Tagen (Vorgabe `90`, `1` bis `365`). Der Tausch (Rotation) verlängert sie nicht; danach meldet sich die App neu an. Einen Zugang ohne Ablauf gibt es nicht. |
| `WEB_TOKEN_MAX_DAYS` | Höchstdauer eines im Browser angelegten Gerätezugangs (Einstellungen, `token-create`) in Tagen (Vorgabe `30`, `1` bis `365`, nie über `TOKEN_MAX_DAYS`): Ein solcher Token trägt keinen Anfrageschlüssel. |
| `REQUEST_PROOF_REQUIRED_FROM` | Ab diesem Tag (`JJJJ-MM-TT`, UTC) muss jeder App-Zugang seine Anfragen mit dem Geräteschlüssel signieren. Ein Zugang ohne Anfrageschlüssel (App vor der Anfragesignatur, Gerät ohne Key Attestation, über die API angelegter Token) bekommt zehn Minuten nach seiner Anmeldung — beim Tausch wie bei jeder Anfrage — `401 request_proof_required` und muss sich mit einer aktuellen App neu anmelden. Leer: ab sofort (`2026-12-28`). Ein späterer Tag gibt älteren Apps Zeit. `off`: solche Zugänge arbeiten weiter unsigniert; das startet im Betrieb nur mit `REQUEST_PROOF_REQUIRED_FROM` in `PROTECTION_OFF_CONFIRMED`. Ob ein Zugang gebunden ist, zeigt die Geräteliste im Konto. |
| `REQUEST_KEY_WITHOUT_ATTESTATION` | `1` bindet auch App-Zugänge von Geräten, für deren Schlüssel Android nicht bürgt (entsperrter Bootloader, anderes System, keine Key Attestation), in der Geräteliste gekennzeichnet; Vorgabe `0`: Solche Geräte sind ab `REQUEST_PROOF_REQUIRED_FROM` zehn Minuten nach jeder Anmeldung abgemeldet. Schwächt die Bindung für alle Konten (docs/SECURITY-DESIGN.md, «Device-bound app tokens»); der Betrieb startet damit nur, wenn `PROTECTION_OFF_CONFIRMED` sie nennt. |
| `PASSKEY_ANDROID_CERTIFICATES` | SHA-256-Fingerabdrücke weiterer Signaturzertifikate der App (mit Komma getrennt), etwa der freien Fassung. Die veröffentlichte App ist eingebaut. Sie entscheiden, wessen Passkeys und Geräteschlüssel der Server annimmt und was `/.well-known/assetlinks.json` nennt. `only:` davor ersetzt die eingebauten, `only:` allein nimmt keine App an. |
| `PROTECTION_OFF_CONFIRMED` | Namen der Einstellungen, die bewusst eine Schutzschicht abschalten (`COOKIE_SECURE`, `HSTS_MAX_AGE`, `REQUEST_PROOF_REQUIRED_FROM`, `REQUEST_KEY_WITHOUT_ATTESTATION`, `REQUIRE_SECOND_FACTOR`, `DB_SUPERUSER_ALLOWED`, `PGSSLMODE`, `DATA_KEY_FILE`), durch Komma getrennt. Ohne Nennung verweigert der Betrieb den Start (UPGRADE.md#schutz-aus). Endgültiges Löschen (Papierkorb, alle Daten) verlangt immer Passwort, Code oder Passkey, auch von der App; `APP_DELETION_STEP_UP_FROM` gibt es nicht mehr. |
| `SESSION_IDLE_MINUTES` | Minuten ohne Betrieb, nach denen eine **Webapp-Sitzung** abgemeldet wird (Vorgabe `240`, also vier Stunden). Betrifft nur den Browser — die Android-App kommt mit Bearer-Token und ohne Cookie, für sie gilt `TOKEN_IDLE_DAYS`. Die Frist GLEITET: Solange jemand arbeitet, läuft sie nicht ab; sie zählt ab der letzten Anfrage. Abschalten lässt sie sich nicht: `0` ist ungültig und verweigert wie jeder ungültige Wert den Start. |
| `SESSION_MAX_HOURS` | Stunden ab der Anmeldung, nach denen eine **Webapp-Sitzung** endet, auch wenn sie benutzt wird (Vorgabe `168`, eine Woche). Anders als `SESSION_IDLE_MINUTES` gleitet diese Frist nicht. Ein ungültiger Wert verweigert den Start mit einer Meldung, die die Variable nennt. |
| `SESSION_ADMIN_IDLE_MINUTES`, `SESSION_ADMIN_MAX_HOURS` | Kürzere Fristen für **Verwaltersitzungen** im Browser: Leerlauf in Minuten (Vorgabe `30`) und Höchstdauer ab der Anmeldung in Stunden (Vorgabe `12`). Höchstens so lang wie `SESSION_IDLE_MINUTES` bzw. `SESSION_MAX_HOURS`. Jede Anfrage der offenen Seite zählt als Betrieb. |

Siehe `UPGRADE.md` für die Änderungen gegenüber der Vorgängerfassung.

## API-Keys einrichten
Ein Verwalter trägt sie im Einrichtungsassistenten oder unter *Mehr → Server-Verwaltung* ein; sie liegen verschlüsselt.

| Anbieter | Wofür | Wo |
| --- | --- | --- |
| **Rebrickable** (nötig) | Katalog, Sets, Teile, Minifiguren, Bilder | <https://rebrickable.com/api/> (Konto, dann Einstellungen → API) |
| **BrickLink** (freiwillig) | Marktpreise | <https://www.bricklink.com/v2/api/register_consumer.page> |
| **Brick Owl** (freiwillig) | Marktpreise, statt BrickLink | <https://www.brickowl.com/user/api_keys> |
| **Brickset** (freiwillig) | Anleitungen, Barcodes | <https://brickset.com/tools/webservices/requestkey> |

BrickLink bindet den Zugang an eine IP-Adresse. Hat dein Anschluss eine **feste öffentliche Adresse**, trag sie mit der
Maske `255.255.255.255` ein. Nur bei wechselnder Adresse gehört bei beiden `0.0.0.0` hin: Der Zugang gilt dann von
**jeder** Adresse, wer ihn hat, kann ihn benutzen. Behandle ihn wie ein Passwort und lösch ihn dort im Zweifel.

Sind beide Schlüssel eingetragen, entscheidet *Zeitpläne und Preise*, wessen Preise gelten. Der Server hält Preise,
Verläufe und Nummern beider Dienste getrennt, ein Wechsel hin und zurück verliert also nichts.

## CSV Format
```csv
set_number,quantity
75192,1
10300,2
```

Ein Export hat dazu `purchase_price`, `condition`, `acquired_at` und `missing_parts`: was einem Exemplar des Sets fehlt,
als `Teilenummer:Farbnummer*Anzahl` oder `Figurennummer*Anzahl`, durch Leerzeichen getrennt (`3001:4*2 fig-000123*1`).
Der Import übernimmt es nur für ein Set, das er anlegt; ein vorhandenes Set behält seine Liste, und ein Eintrag, den er
nicht lesen kann, fällt weg.


## Tests

```bash
export TEST_DATABASE_URL=postgres://tester:tester@127.0.0.1:5432/cattest
REQUIRE_DB=1 npm test                         # ganze Suite, parallel
REQUIRE_DB=1 npm test -- test/devices/qr-address.test.js  # einzelne Dateien, gleicher Aufbau
REQUIRE_DB=1 npm test -- test/qr-address.test.js  # dasselbe: ein Name findet die Datei in ihrem Ordner
REQUIRE_DB=1 npm test -- test/devices         # alle Dateien eines Bereichs
npm run test:serial                          # alles nacheinander auf der Basis-DB
npm run test:unit                            # nur Dateien ohne Datenbank und Browser
```

`npm test` (`scripts/test-run.js`) baut einmal nach `dist/`, legt aus
`TEST_DATABASE_URL` eine Vorlage-Datenbank `<name>_template` an (Basis und
Migrationen) und gibt jeder Testdatei eine eigene Kopie davon. Die Dateien
laufen parallel (`TEST_PARALLEL`, Vorgabe doppelte Kernzahl, höchstens 8),
Browser-Tests und Dateien mit der Marke `@serial` danach einzeln. Was die
Suite an Datenbanken und Rollen anlegt, heisst `<name>_template_…`; der nächste
Lauf räumt Reste davon ab. Der Benutzer der Test-DB braucht `CREATEDB`, einige
Dateien (Datenbankrolle, Sicherung) Superuser-Rechte.

Den Bau überspringt der Lauf, wenn sich die Quellen seit dem letzten Bau nicht
geändert haben: `dist/.test-build-hash` hält einen Inhalts-Hash über Server-
Quellen, Migrationen, `public/js`, Sprachdateien, Bauskripte und
`package-lock.json`. `npm run test:unit` (`--unit`) wählt die Dateien, die keinen
Datenbank-, Server- oder Browser-Helfer nennen, und legt keine Vorlage an; sie
laufen gegen eine unerreichbare Datenbank mit `REQUIRE_DB=1`, eine falsch
eingeordnete Datei wird also rot statt übersprungen.

| Variable | Wirkung |
|---|---|
| `TEST_DATABASE_URL` | Basis-Datenbank. Ohne sie laufen nur die Tests ohne Datenbank. |
| `REQUIRE_DB=1` | Eine fehlende Datenbank (oder fehlende Rechte, `psql`, `pg_dump`) ist ein Fehler statt eines Überspringens. In der CI gesetzt. |
| `REQUIRE_BROWSER=1` | Dasselbe für Chrome: Ohne Browser schlagen die Browser-Tests fehl, statt still zu überspringen. `npm test` setzt es selbst. |
| `SKIP_BROWSER=1` | Erlaubt `npm test` ausdrücklich, Browser-Dateien ohne Chrome zu überspringen (sonst rot). |
| `CHROME_BIN` | Pfad zu Chrome/Chromium, falls nicht unter `/usr/bin/google-chrome` oder `/usr/bin/chromium`. |
| `CADDY_BIN` | Pfad zu `caddy` für die Caddyfile-Tests; ohne ihn übersprungen. |
| `REQUIRE_CADDY=1` | Ein fehlender Caddy ist ein Fehler. In der CI gesetzt (Caddy aus dem Image in `compose.yaml`). |
| `REQUIRE_BASE_TEXT=1` | Der Textvergleich von `db/base.sql` ist rot statt übersprungen, wenn `pg_dump` eine andere Hauptversion hat als die im Kopf der Datei. In der CI gesetzt. |
| `TEST_PARALLEL_BROWSER` | Browser-Dateien gleichzeitig (Vorgabe 1; je Datei eigene Datenbank, Port und Chrome-Profil). In der CI 2. |
| `TEST_CHROME_SHARED` | `1`: ein Chrome für alle Browser-Dateien, je Test ein eigener Browser-Kontext (Versuch; gemessen nicht schneller, Vorgabe aus). |
| `TEST_NACHLAUF=aus` | Eine Fristüberschreitung ist rot. Sonst läuft die Datei einzeln nach und erscheint als Warnung am Ende des Laufs. |

Ohne `REQUIRE_DB=1` (bzw. mit `SKIP_BROWSER=1`) ist ein grüner Lauf kein Beleg:
Die betroffenen Dateien überspringen sich dann selbst.

**Aufbau:** Die Testdateien liegen in Ordnern nach Bereich, wie `src/` und
`views/` gegliedert; die Art steht im Namen. Ein Dateiname kommt im Baum nur
einmal vor (`scripts/checks/check-counter-checks.js` prüft das), damit ein Verweis
`x.test.js` in einer Gegenprobe eindeutig bleibt.

| Ordner | Inhalt |
|---|---|
| `account`, `login`, `session`, `devices` | Konten und Verwaltung der Konten, Anmeldung samt Passwort, zweitem Faktor und Passkeys, Sitzungen und Geräte-Token, Geräte (Kopplung, Attestierung, Anfragesignatur) |
| `household`, `shares` | Haushalt, Freigaben |
| `collection`, `parts`, `wanted`, `catalog` | Sets, Erfassungen, Lagerorte, CSV-Import und -Export; Teile, Minifiguren, Bauliste; Wunschliste; Katalog und Barcode |
| `finances`, `vouchers` | Finanzen, Preise, Preisalarme; Gutscheine |
| `images`, `instructions`, `jobs`, `mail` | Bilder und Bild-Proxy, Anleitungen und PDF, Hintergrundaufträge, Mail |
| `clients` | ausgehende Abrufe (`clients/`, Weiterleitungen, Grenzen) |
| `management` | Einstellungen, Einrichtung, Verwaltungsseite, Monitor, Datenexport |
| `security` | Zugriffsschutz quer über die Bereiche (fremde Konten, CSRF, Grenzen, Drosselung, Idempotenz, Geheimnisse) |
| `db` | Schema, Migrationen, Transaktionen, Rollen, Zeilenschutz |
| `contract` | API-Vertrag, OpenAPI, erzeugte Typen |
| `ui`, `layout` | Oberfläche allgemein (jsdom und Chrome); Masse in allen Designs, Breiten und Schriftgrössen |
| `ops` | Betrieb und Werkzeuge: Compose, Caddy, Sicherung, Schlüssel, Start, CI-Skripte, Bündel, Abdeckung, Strukturregeln |

| Art | Woran erkennbar |
|---|---|
| mit Datenbank | Name endet auf `-db.test.js` |
| im echten Chrome (Layout, Tastatur, CSP) | Name endet auf `-browser.test.js`, `helpers/app-browser` |
| Oberfläche in jsdom | Name endet meist auf `-ui.test.js`, `helpers/ui` (Antworten gegen den API-Vertrag geprüft) |

**Abdeckung:** `npm run coverage` (= `npm test -- --coverage`) misst Server
(`dist/`) und Oberfläche (über ein Mess-Bündel mit Sourcemap bis `public/js/`)
und schreibt `coverage/lcov.info`, `coverage-final.json`, `coverage-summary.json` und
`coverage/areas.json`. `node scripts/coverage.js check` vergleicht die
Bereiche mit `scripts/coverage-limits.json`.

**In der CI** läuft die Suite in fünf Teilen (`npm test -- --shard i/5 --summary
<datei>`). Die Dateien werden nach ihrer gemessenen Laufzeit verteilt
(`scripts/test-durations.json`): die längste zuerst auf den Teil mit der wenigsten
Arbeit, Browser-, `@serial`- und übrige Dateien nach ihrer Parallelität gewichtet;
eine ungemessene Datei zählt mit dem Median ihrer Art. Der Pflicht-Job `test`
wartet auf alle Teile und die Prüfungen, gibt mit `node scripts/test-run.js
--aggregate <ordner>` die gemeinsame Abschlusszeile samt Sekunden je Teil aus und
prüft die mit `node scripts/coverage.js merge <ordner>` zusammengeführte
Abdeckung. Als Artefakt `test-durations` legt er die Laufzeiten dieses Laufs über
die eingecheckten; laufen die Teile auseinander, ersetzt diese Datei
`scripts/test-durations.json`. Lokal schreibt `npm test -- --durations
scripts/test-durations.json` dieselbe Messung.

Die API gibt es nur unter `/api/v2/`. Ihr Vertrag (zod-Schemata in
`src/contract/`) wird im Testlauf an jeder Antwort geprüft; der Abgleich
mit der Android-App liest `shared/app-interface.json` (aus dem Quelltext der App erzeugt;
`test/contract/app-interface.test.js`).

Regeln für neue Tests stehen in `docs/CONTRIBUTING-RULES.md` (englisch): Ein Test prüft
Verhalten, nicht Quelltext; er nennt im Kopf seine Gegenprobe (was kaputt
gemacht wurde und welcher Teil dann rot war); leere Listen prüfen nichts.
