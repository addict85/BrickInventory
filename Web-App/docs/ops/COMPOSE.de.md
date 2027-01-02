# Dienste in `compose.yaml`

*Deutsch · [English](COMPOSE.md)*

`compose.yaml` bleibt beim Betreiber unverändert; jede Einstellung geht über `.env`
(`.env.example`). Hier steht, was jeder Dienst tut und warum er so gebaut ist; die
Kommentare in `compose.yaml` verweisen hierher.

## Überblick

| Dienst | Image | Läuft | Aufgabe |
|---|---|---|---|
| `postgres` | offiziell, `postgres:18-alpine` | dauernd | Datenbank, nur im internen Netz `db-net` |
| `db-roles` | `BRICK_IMAGE` | einmal je `up` | legt die Datenbankrollen an oder gleicht sie an (`dist/startup/databaseRoles.js` mit `postgres/app-role.sql`), vor den Migrationen |
| `keys` | `BRICK_IMAGE` | einmal je `up` | bereitet `./keys` vor und prüft den Datenschlüssel (Secret `data_key`); er legt nur dort einen an, wo kein Secret gesetzt ist (`create-keys.sh`) |
| `data-permissions` | `BRICK_IMAGE` | einmal je `up` | übergibt `./data` an `brickinv` (`data-permissions.sh`) |
| `migration` | `BRICK_IMAGE` | einmal je `up` | Basisschema beim ersten Start, danach offene Migrationen (`dist/startup/migrate.js`) |
| `db-grants` | `BRICK_IMAGE` | einmal je `up` | derselbe Schritt nach den Migrationen ([Rechte nach den Migrationen](UPGRADE.de.md#rechte-nach-migration)) |
| `app` | `BRICK_IMAGE` | dauernd | beantwortet Anfragen (`ROLE=web`) |
| `jobs` | `BRICK_IMAGE` | dauernd | arbeitet die Auftragstabelle ab (`ROLE=jobs`), nimmt keine Anfragen an |

Reihenfolge beim Start: `keys` → `data-permissions` und `postgres` → `db-roles`;
nach beiden `migration` → `db-grants` → `app` und `jobs`. HTTPS macht dein eigener Reverse-Proxy vor `app` an der festen
Adresse `PROXY_IP`; er gehört nicht zu dieser Datei (README.md, „Reverse-Proxy“).

## Einmal-Dienste

Jeder Einmal-Dienst hat genau die Rechte seines Schritts und endet danach; `app`
und `jobs` laufen dann ohne root und ohne jede Capability.

- `keys` sieht `./keys` schreibend und `./data` nur lesend, ohne Netz. Der
  Datenschlüssel selbst ist das Secret `./secrets/data_key` aus `setup-secrets.sh`; eine eigene Compose-Datei ohne dieses
  Secret bekommt ihn hier, einmal (32 Zufallsbytes, base64, nur für `brickinv` lesbar). Er
  benennt ein altes `datenschluessel` um und legt keinen neuen an, solange `./data`
  schon Daten enthält ([Datenschlüssel](UPGRADE.de.md#schluessel-ordner)).
- `data-permissions` sieht nur `./data`, ohne Netz. Er repariert Eigentümer,
  Markierung und Unterordner (`BRICKINV_CHOWN`). Ein Symlink, den ein Fehler in
  der App dort hinterlässt, führt `chown` höchstens in das schreibgeschützte Image.

Zusammengelegt sind sie bewusst nicht. `keys` und `data-permissions` laufen zwar
mit demselben Image als root, ein gemeinsamer Dienst sähe aber `./keys` und
`./data` zugleich schreibend; `test/ops/compose-hardening.test.js` hält fest, dass
`data-permissions` nur `./data` sieht. `db-roles` und `db-grants` sind derselbe
Schritt vor und nach den Migrationen; sie kommen aus dem App-Image, die Rollen passen also immer zu den Migrationen.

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

<a id="alte-namen"></a>
<a id="alte-dienstnamen"></a>
## Alte Namen

Bis Dezember 2026 trugen Dienste und Dateien beim Betreiber deutsche
Namen. Eine bestehende Installation läuft mit ihnen weiter:

| Alt | Neu | Ausweichweg |
| --- | --- | --- |
| Dienste `schluessel`, `daten-rechte`, `caddy-rechte`, `db-rolle` | `keys`, `data-permissions`, keiner (Caddy ist weg), `db-roles` | alte Namen als Dienste im Profil `legacy-names`, die nie starten |
| Ordner `./geheimnisse` | `./secrets` (nur Vorgabe von `compose.yaml`) | der Ordner bleibt, wo er ist; `check-image.sh`/`setup-secrets.sh` tragen `SECRETS_DIR=./geheimnisse` in `.env` ein |
| Variable `GEHEIMNIS_ORDNER`, `PGDATEN_ORDNER` | `SECRETS_DIR`, `PG_DATA_DIR` | `${NEW:-${OLD:-…}}` in `compose.yaml` |

Eine eigene Compose-Datei nach altem Muster (alte Dienst- und Containernamen,
`./geheimnisse/…`, `./schluessel`, eigener Caddy)
läuft mit den Skripten dieser Fassung weiter: Sie benennen nichts beim Betreiber
um, und die Images behalten ihre Pfade (`/app/schluessel` hat einen Ausweichweg
in `docker-entrypoint.sh`). `test/ops/old-compose-file.test.js` prüft das.
Die Ausnahme ist eine Datei, die die Datenbank aus `POSTGRES_IMAGE` nimmt: `check-image.sh` lehnt sie ab
([UPGRADE](UPGRADE.de.md#eigenes-postgres-image)).

Die alten Dienstnamen gibt es nur, damit eine eigene Override-Datei, die einen
alten Namen nennt, weiter lädt; ohne sie bräche Compose mit „service has neither
an image nor a build context“ ab. Was eine solche Datei dort einstellt, wirkt
nicht mehr: auf die neuen Namen umstellen. Die Skripte in den
Containern (`create-keys.sh`, `data-permissions.sh`) melden sich noch deutsch, die aus `scripts/ops` englisch. `test/ops/compose-legacy-names.test.js`,
`compose-env-settings.test.js`, `secrets-set-up.test.js`, `image-check.test.js`
und `old-compose-file.test.js` prüfen die Ausweichwege.
