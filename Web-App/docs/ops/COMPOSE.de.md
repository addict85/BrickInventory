# Dienste in `compose.yaml`

*Deutsch · [English](COMPOSE.md)*

`compose.yaml` bleibt beim Betreiber unverändert; jede Einstellung geht über `.env`
(`.env.example`). Hier steht, was jeder Dienst tut und warum er so gebaut ist; die
Kommentare in `compose.yaml` verweisen hierher.

## Überblick

| Dienst | Image | Läuft | Aufgabe |
|---|---|---|---|
| `postgres` | `POSTGRES_IMAGE` | dauernd | Datenbank, nur im internen Netz `db-net` |
| `db-roles` | `POSTGRES_IMAGE` | einmal je `up` | legt die Datenbankrollen an oder gleicht sie an (`postgres/app-role.sh`), vor den Migrationen |
| `keys` | `BRICK_IMAGE` | einmal je `up` | legt den Datenschlüssel `./keys/data-key` an (`create-keys.sh`) |
| `data-permissions` | `BRICK_IMAGE` | einmal je `up` | übergibt `./data` an `brickinv` (`data-permissions.sh`) |
| `migration` | `BRICK_IMAGE` | einmal je `up` | Basisschema beim ersten Start, danach offene Migrationen (`dist/startup/migrate.js`) |
| `db-grants` | `POSTGRES_IMAGE` | einmal je `up` | dasselbe Rollenskript nach den Migrationen ([Rechte nach den Migrationen](UPGRADE.de.md#rechte-nach-migration)) |
| `app` | `BRICK_IMAGE` | dauernd | beantwortet Anfragen (`ROLE=web`) |
| `jobs` | `BRICK_IMAGE` | dauernd | arbeitet die Auftragstabelle ab (`ROLE=jobs`), nimmt keine Anfragen an |
| `caddy-permissions` | `CADDY_IMAGE` | einmal je `up` | übergibt Caddy (10443:10443) seine Ordner, das Volume `ca-root` und den Schlüssel der eigenen CA |
| `caddy` | `CADDY_IMAGE` | dauernd | HTTPS vor der App |

Reihenfolge beim Start: `keys` → `data-permissions` und `postgres` → `db-roles`;
nach beiden `migration` → `db-grants` → `app` und `jobs`; `caddy` nach `app` und
`caddy-permissions`.

## Einmal-Dienste

Jeder Einmal-Dienst hat genau die Rechte seines Schritts und endet danach; `app`
und `jobs` laufen dann ohne root und ohne jede Capability.

- `keys` sieht `./keys` schreibend und `./data` nur lesend, ohne Netz. Er legt den
  Schlüssel einmal an (32 Zufallsbytes, base64, nur für `brickinv` lesbar),
  benennt ein altes `datenschluessel` um und legt keinen neuen an, solange `./data`
  schon Daten enthält ([Datenschlüssel](UPGRADE.de.md#schluessel-ordner)).
- `data-permissions` sieht nur `./data`, ohne Netz. Er repariert Eigentümer,
  Markierung und Unterordner (`BRICKINV_CHOWN`). Ein Symlink, den ein Fehler in
  der App dort hinterlässt, führt `chown` höchstens in das schreibgeschützte Image.
- `caddy-permissions` nimmt das Caddy-Image, nicht das offizielle: sonst käme ein
  zweites, ungeprüftes Caddy-Binary in den Betrieb, obwohl nur `chown` läuft.

Zusammengelegt sind sie bewusst nicht. `keys` und `data-permissions` laufen zwar
mit demselben Image als root, ein gemeinsamer Dienst sähe aber `./keys` und
`./data` zugleich schreibend; `test/ops/compose-hardening.test.js` hält fest, dass
`data-permissions` nur `./data` sieht. `db-roles` und `db-grants` sind dasselbe
Skript vor und nach den Migrationen. `caddy-permissions` braucht ein anderes Image.

## Datenbankrollen

`brickinventory` ist der Superuser der Datenbank und nur `postgres`, `db-roles`
und `db-grants` bekannt. Datenbank und Tabellen gehören `brickinventory_migration`
(Dienst `migration`). `app` verbindet sich als `brickinventory_app` und darf nur
Zeilen der Konten lesen und schreiben, deren Sitzung oder Token es der Datenbank
zeigt; `jobs` als `brickinventory_jobs` (dieselben Zeilen, und es darf das Konto
eines Auftrags nennen). Für Arbeit über Konten hinweg nutzt `jobs` zusätzlich
`brickinventory_system_jobs` (Tabellenrechte der Systemrolle, fremde Zeilen nur über die Policy
`system_jobs` auf den Tabellen, die Aufträge brauchen), `app` `brickinventory_system_web` (keine Tabelle
mit Zeilenschutz, Konten und Zugänge nur über die `sys_*`-Funktionen der Eigentümerin). Keine der beiden hat `BYPASSRLS`; die alte Systemrolle
`brickinventory_system` bekommt kein Dienst mehr. Jedes Passwort liegt als
Datei in `./secrets/` (`SECRETS_DIR`) und geht nur an die Dienste, die es brauchen
([Datenbankrollen](UPGRADE.de.md#eigene-datenbankrolle)).

## Caddy

Drei Wege zum Zertifikat für `BRICK_HOST`, beim Start gewählt:

- eine eigene, auf `BRICK_HOST` beschränkte CA in `CADDY_DIR/ca` (`scripts/ops/setup-ca.sh`);
- `BRICK_TLS=acme`: ein öffentlicher Name mit Let's Encrypt, ohne eigene CA;
- `CA_WITHOUT_NAME_CONSTRAINTS=yes`: Caddys eigene CA, auf jedem Gerät für jede
  Adresse gültig — nur ausdrücklich, nie als stiller Rückfall.

Ohne einen davon startet Caddy nicht. Port 80 leitet nur um, `/ca.crt` gibt es nur
über HTTPS, und das Log nennt den Fingerabdruck zum Vergleich. Nur `root.crt`
verlässt Caddy: die Schleife im Startskript (`caddy-entrypoint.sh`, in den Container eingehängt) kopiert sie in das Volume `ca-root`,
das `app` nur lesend sieht. `CADDY_ENABLED=0` lässt `caddy` und
`caddy-permissions` weg, für einen eigenen Proxy vor der App an `PROXY_IP`
(README.md, „Eigener Proxy statt Caddy“).

Mit einem öffentlichen Zertifikat merkt sich die Android-App neben der Wurzel auch
den Schlüssel des Serverzertifikats (Android-App/docs/SECURITY.md, „Neuer
Serverschlüssel unter öffentlicher CA“). Jede Erneuerung mit neuem Schlüssel fragt
deshalb einmal nach dem neuen Fingerabdruck. Caddy behält seinen Schlüssel beim
Erneuern (`reuse_private_keys`). Wer das Zertifikat vor einem eigenen Proxy selbst
holt, erneuert mit demselben Schlüssel (certbot `--reuse-key`) oder kündigt den
neuen vorher mit `TLS_NEXT_SPKI` an (UPGRADE.md#schluessel-ankuendigen); dann wechselt
die App ohne Frage. Eine angemeldete App nimmt auch einen Schlüssel an, für den sich der Server selbst
ausweist (`TLS_PROOF_ADDRESS`, UPGRADE.md#server-nachweis). Mit der eigenen CA wird die Wurzel gepinnt; dort fragt keine
Erneuerung.

<a id="alte-namen"></a>
<a id="alte-dienstnamen"></a>
## Alte Namen

Bis Dezember 2026 trugen Dienste, Volume und Dateien beim Betreiber deutsche
Namen. Eine bestehende Installation läuft mit ihnen weiter:

| Alt | Neu | Ausweichweg |
| --- | --- | --- |
| Dienste `schluessel`, `daten-rechte`, `caddy-rechte`, `db-rolle` | `keys`, `data-permissions`, `caddy-permissions`, `db-roles` | alte Namen als Dienste im Profil `legacy-names`, die nie starten |
| Volume-Schlüssel `ca-wurzel` | `ca-root` | `name:` zeigt auf das bestehende Docker-Volume `<Projekt>_ca-wurzel`; der alte Schlüssel bleibt für Override-Dateien |
| Ordner `./geheimnisse` | `./secrets` (nur Vorgabe von `compose.yaml`) | der Ordner bleibt, wo er ist; `check-image.sh`/`setup-secrets.sh` tragen `SECRETS_DIR=./geheimnisse` in `.env` ein |
| Variable `GEHEIMNIS_ORDNER`, `PGDATEN_ORDNER` | `SECRETS_DIR`, `PG_DATA_DIR` | `${NEU:-${ALT:-…}}` in `compose.yaml` |
| `caddy/ca/zwischen.key`, `zwischen-kette.crt`, `zwischen.crt` | `intermediate.key`, `intermediate-chain.crt`, `intermediate.crt` | `setup-ca.sh` legt die alten Namen als harte Links auf dieselben Dateien an; Caddys Startskript nimmt die alten, solange `intermediate.key` fehlt |
| Pfade im Container `/ca-wurzel`, `/ca-eigen` | `/ca-root`, `/ca-own` | keiner nötig: nur innerhalb von `compose.yaml` |

Eine eigene Compose-Datei nach altem Muster (alte Dienst- und Containernamen,
`./geheimnisse/…`, `./schluessel`, `caddy/ca/zwischen.*`, Volume `ca-wurzel`)
läuft mit den Skripten dieser Fassung weiter: Sie benennen nichts beim Betreiber
um, und die Images behalten ihre Pfade (`/app/schluessel` hat einen Ausweichweg
in `docker-entrypoint.sh`). `test/ops/old-compose-file.test.js` prüft das.

Das Docker-Volume behält seinen Namen `<Projekt>_ca-wurzel` auch bei neuen
Installationen: Compose kann nicht prüfen, ob es schon eines gibt, und ein neues
Volume liesse das alte verwaist zurück.

Die alten Dienstnamen gibt es nur, damit eine eigene Override-Datei, die einen
alten Namen nennt, weiter lädt; ohne sie bräche Compose mit „service has neither
an image nor a build context“ ab. Was eine solche Datei dort einstellt, wirkt
nicht mehr: auf die neuen Namen umstellen. Die Logzeilen der Skripte sind
Oberflächentext und bleiben deutsch. `test/ops/compose-legacy-names.test.js`,
`compose-env-settings.test.js`, `secrets-set-up.test.js`, `image-check.test.js`,
`ca-own-root.test.js` und `old-compose-file.test.js` prüfen die Ausweichwege.
