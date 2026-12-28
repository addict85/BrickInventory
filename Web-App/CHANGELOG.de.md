# Änderungen

*Deutsch · [English](CHANGELOG.md)*

Alle nennenswerten Änderungen der Web-App stehen hier, im Format von
[Keep a Changelog](https://keepachangelog.com/de/1.1.0/); die Fassungen folgen
[Semantic Versioning](https://semver.org/lang/de/). Ein Etikett `vX.Y.Z` auf `main`
veröffentlicht die Images mit diesem Abschnitt als Release-Text
([`docs/RELEASING.md`](../docs/RELEASING.de.md)).

Was sich für Betreiber ändert, steht in [`docs/ops/UPGRADE.md`](docs/ops/UPGRADE.de.md)
(„Brechende Schritte je Fassung“). Warum sich der Code geändert hat, steht in der
Commit-Nachricht der Änderung (seit dem 23. Dezember 2026 auf Englisch): `git log -p -- <datei>` und `git blame` finden sie.

Die frühere Änderungsgeschichte (Ordner `CHANGELOG/`, 13 Teile, Nachträge bis 154,
rund 14 600 Zeilen) liegt vollständig in git:

```sh
git show 83d65e5d:Web-App/CHANGELOG/README.md          # Inhaltsverzeichnis
git ls-tree --name-only 83d65e5d Web-App/CHANGELOG/    # die Teile
git grep -n "Suchbegriff" 83d65e5d -- Web-App/CHANGELOG
```

## [Unreleased]

## [2.2.0] - 2026-12-27

Migrationen 0290–0311, alle schnell.

### Sicherheit

- Gutschein-PDFs werden in einem eigenen Prozess mit Grenze für Speicher und Zeit gelesen und exportiert und nur bis zu
  einer festen Grösse entpackt: Eine kleine, dafür gebaute Datei konnte den Speicher des Servers füllen oder alle
  Anfragen aufhalten. Ein Export umfasst höchstens 300 Karten; ein unlesbares Original wird neu gezeichnet, statt den
  Export zu beenden.
- Eine Anfrage, die beim Ende ihrer Sitzung (Abmelden, Beenden von einem anderen Gerät) noch offen ist, holt die Sitzung
  nicht mehr zurück.
- Eine neu gesendete Einladung zu einer Freigabe beendet auch eine Bestätigung, die mit dem alten Link noch lief.
- `POST /api/v2/outbox/batch` zählt jeden Eintrag zum Anfrage-Budget statt einer für bis zu 50 Einträge.
- Die Datenbankrollen von App und Jobs lesen die Liste der eingespielten Migrationen nur noch und hängen an die
  Log-Tabelle nur an; alte Log-Zeilen entfernt die stündliche Bereinigung.
- Ein Wechsel des Mailservers wird allen Administratoren gemeldet, und zwar über den bisherigen Mailserver.
- Der Anfragebeweis hat eine Version 3, die auch die Adresse des Servers signiert: Ein Beweis gilt damit an keiner
  anderen. Der Server nimmt sie neben den Versionen 1 und 2 an und kündigt sie in `GET /api/v2/auth/me` an, wenn
  `APP_BASE_URL` gesetzt ist.

### Hinzugefügt

- Die Detailseite eines Sets hat einen Link «Teile & Minifiguren anzeigen». Er öffnet die Bauliste für dieses Set, jede
  Zeile ist vollständig; wem etwas fehlt, der reduziert «Vorhanden» und erzeugt gleich das BrickLink-XML. Das Fehlende
  wird beim Set gespeichert, die Detailseite zeigt die Anzahl, und zurück führt wieder dorthin. Eine von Hand
  zusammengestellte Liste wartet so lange.
- Fehlende Teile gehen mit ihrem Set mit: in den Papierkorb und zurück, in ein anderes Konto und als Spalte
  `missing_parts` in den CSV-Export und -Import der Sets. Neue Routen: `GET` und
  `PUT /api/v2/sets/{set_number}/missing-parts`.

### Geändert

- Auf dem Telefon passen die Zeilen der Bauliste auf den Bildschirm: Der Name steht unter der Nummer.
- Gutschein-PDFs zählen zum Upload-Kontingent des Kontos (`UPLOAD_QUOTA_MB`), wie hochgeladene Anleitungen.
- Die Teilesuche findet von Hand auf Deutsch erfasste Namen wieder und mit demselben Wort die englischen des
  Katalogs: «Stein» findet «Stein vom Flohmarkt» und «Brick 2 x 4».
- Eigene Teile öffnen in einem Bruchteil der Zeit (18 000 Teile: 1,0 s auf 0,1 s je Seite); auch die Galerie nach
  Kaufpreis, das Set-Detail und die Finanzen sind schneller, und Preise für Sets anderer Konten lassen die eigene
  Bewertung nicht mehr von vorn beginnen.
- `GET /parts/manual` ohne `page_size` endet bei 50 000 Teilen; `total` nennt alle. `search_also` ist ein zweiter
  Suchtext für die Teilelisten, `GET /settings/raw` nennt auch `effective_condition`.

### Behoben

- Nach dem Neuladen behält die Adresse einer Seite ihre Filter; bisher gingen sie verloren, wenn die Seite spät lud.
- Ein grosser Import hält nicht mehr die Hintergrundarbeiten aller auf: Stücklisten-PDFs und Importe, auf die jemand
  wartet, gehen vor und behalten einen Platz frei (ab `JOB_PARALLEL=2`), und die Konten wechseln sich ab.
- Ein Zeitplan (Preise, Bereinigung), dessen nächster Lauf nicht eingetragen werden konnte, wird binnen Minuten neu
  eingetragen, nicht erst beim nächsten Start.
- Nach Jahr, Name oder Preis sortiert wiederholte eine grosse Sammlung beim Blättern einige Sets und zeigte andere
  nie; ebenso ein Teil in mehreren Farben bei den eigenen Teilen.
- Eine Freigabe ohne Finanzen zeigt keine Kaufpreise, was auch immer die App beim Anlegen geschickt hat;
  bestehende Freigaben werden berichtigt.
- Wer eine Seite verlässt, während Bilder laden, hinterlässt auf dem Server keine offenen und temporären Dateien mehr.
- Kacheln ohne Bild zeigen Platzhalter, Anzahl und Preis mittig.

## [2.1.0] - 2026-12-26

Betreiber: Die `compose.yaml` benennt die Container um; wer sie übernimmt, passt einen eigenen Proxy und Skripte an
([`docs/ops/UPGRADE.de.md`](docs/ops/UPGRADE.de.md#container-namen)). Die Images allein laufen auch mit der `compose.yaml` von 2.0.0.

### Hinzugefügt

- Der Server weist sich gegenüber der angemeldeten Android-App mit der Anmeldung aus, die beide schon teilen: Die App
  bestätigt einen verlorenen Pin oder einen neuen Serverschlüssel unter einem öffentlichen Zertifikat ohne QR-Code und
  ohne Abtippen. Nötig ist die App-Fassung, die danach fragt; ältere Apps und Server arbeiten wie bisher. Mit einem
  Proxy vor Caddy oder an seiner Stelle `TLS_PROOF_ADDRESS` setzen
  ([`docs/ops/UPGRADE.de.md`](docs/ops/UPGRADE.de.md#server-nachweis)).

### Geändert

- Container heissen Dienst zuerst (`app-brickinventory`, `db-brickinventory`, …); ein eigener Proxy leitet an
  `app-brickinventory:3000` weiter ([`docs/ops/UPGRADE.de.md`](docs/ops/UPGRADE.de.md#container-namen)).

### Behoben

- Android-App: Ein im Hintergrund bei gesperrtem Telefon gemerkter Serverschlüssel führt nicht mehr dazu, dass die App
  nach dem nächsten Start vergisst, wem sie vertraut, und nach dem eigenen Server fragt.
- Android-App: Der Katalog behält seine Jahresleiste, wenn das Telefon dazwischen gesperrt war, und „Erneut versuchen“
  bringt sie zurück.
- `compose.yaml` startet wieder ohne `BRICK_NETWORK_NAME`: Das Netz hatte einen leeren Namen, und Docker lehnte es mit
  „invalid name: name is empty“ ab.
- Die erste Ansicht und der Set-Dialog blockieren ein langsames Telefon weniger lang: Sie entstehen in kurzen Schritten,
  und die Zahlen- und Datumsformate des Browsers werden vorbereitet, während die Daten unterwegs sind.

## [2.0.0] - 2026-12-24

Betreiber: vor dem Update die Bruchstellen in [`docs/ops/UPGRADE.de.md`](docs/ops/UPGRADE.de.md) lesen. Alle Ausweichwege aus `compat.json` bleiben bis 3.0.0.

### Hinzugefügt

- Releases nach SemVer: Ein Etikett `vX.Y.Z` gibt das auf `main` gebaute und signierte Image
  unter `X.Y.Z`, `X.Y` und `latest` frei und legt ein GitHub-Release mit diesem Abschnitt an
  (`docs/RELEASING.md`).
- Lizenzen: `npm run lint` prüft die Lizenz jedes ausgelieferten Pakets gegen eine Positivliste
  (`scripts/checks/check-licenses.js`); das Kontomenü zeigt sie unter „Open-Source-Lizenzen“.
  PDF.js liegt mit seinem Apache-2.0-Text aus.
- Demo mit einem Befehl: `docker compose -f compose.demo.yaml up` (nur lokal, ohne TLS).
- Rückgängig für die CSV-Importe von Teilen, Minifiguren, Merkliste und Preisalarmen: Die
  Meldung nach dem Import bietet „Rückgängig“ (30 Minuten, bis zum nächsten Import); der Server
  führt dazu ein Import-Journal (Migration 0270, `POST /api/v2/imports/undo`). Die Rückfrage vor
  dem Import entfällt.
- Teileliste nach Kategorie: `GET /api/v2/parts?order=category` (auch für Gäste einer Freigabe)
  sortiert per Cursor nach dem Kategorienamen und nennt ihn in `category_label`; die Ansicht
  bietet dann neben dem Farbsprung einen Sprung zur Kategorie (Namen über die Kategoriewörter).

### Geändert

- Leistung: Cursor-Blättern (`cursor`, `next_cursor`) auch für Minifiguren, Merkliste und
  Finanzlisten; Katalog-Abgleich liest per Stream über csv-parse, schreibt Blöcke zu 5000 Zeilen
  und tauscht die Tabelle per Umbenennen (Migration 0262); reine API-Lesezugriffe antworten
  `private, no-cache` mit ETag und 304; Preisalarm-Lauf in einer Abfrage; `QUERY_BUDGET=1` nennt
  die Anweisungen je Antwort in `X-Query-Count`. CI: Last mit 50 Nutzern, Lighthouse Desktop und
  Handy für alle Hauptansichten, Laufzeitgrenze der Suite (15 Min.), nächtliche Mutationstests.
- Oberfläche: Das Menü unter dem Namen zeigt nur noch „Konto & Einstellungen“, Quellcode und
  „Abmelden“; Haushalt, Freigaben und Android-App stehen unter „Mehr → Konto“, wo „Abmelden“ die
  Gruppe abschliesst. Ohne `APP_BASE_URL` ist „QR-Code generieren“ gesperrt und sagt warum
  (`GET /settings/tls` meldet `pairing_available`); die ersten Schritte haben für das erste Set einen
  eigenen Knopf. Die Kachel „Minifiguren“ erscheint wie „Anleitungen“ erst ab einer, eine
  Geschenk-Karte sagt „Erhalten“ statt „Gekauft“, der Preisalarm erklärt sich ohne BrickLink-Zugang
  (`bricklink_access` in der Preisgeschichte eines Sets), und ein leeres Konto bekommt unter
  „Import und Export“ einen Satz statt leerer Exporte. Die Android-App löscht Wiederherstellbares
  überall ohne Rückfrage, mit „Rückgängig“.
- Server: Der Datenexport läuft je Konto einmal und auf der Instanz höchstens zweimal gleichzeitig
  und hält beim Senden keine Datenbankverbindung mehr; das Upload-Kontingent steht an den Zeilen der
  Dateien (Migration 0252) statt aus Ordner-Scans; das Startpasswort des ersten Verwalters liegt in
  `keys/start-password/` statt in `data/`; der Brickset-Schlüssel geht per POST statt in der
  Adresse; die Anmeldebremse speichert Adressen nur als HMAC; Wunschlisten-XML liest numerische
  Entitäten und CDATA; Rollen und Rechte stehen in `postgres/app-role.sql`; alte Variablennamen
  stehen in einer Liste in `compat.json`, und `compose.yaml` reicht die toten `PG_*`-Variablen nicht
  mehr durch (UPGRADE.md, „Brechende Schritte je Fassung“).
- Images: `latest` zeigt auf das neueste Release, nicht mehr auf den letzten Bau von `main`;
  der heisst jetzt `edge` (UPGRADE.md, „Brechende Schritte je Fassung“). Die Images entstehen
  mit `SOURCE_DATE_EPOCH` aus dem Commit (`docs/REPRODUCIBLE-BUILDS.md`).

### Behoben

- Sammlungen mit mehr als 5000 verschiedenen Einzelteilen: Teileliste und Teilebewertung fragten die Datenbank einmal je Teil. Die Liste brauchte eine halbe Minute und mehr, und die App blieb bei langsamem Server auf „Lädt…“ stehen.
- Lesende Anfragen warten nicht mehr auf die Platte: Jede Transaktion einer Anfrage erzwang beim COMMIT
  einen WAL-Flush, eine langsame Platte hielt so alle Anfragen gleichzeitig auf (Migration 0280).
- Minifiguren: Eine Seite sucht Mengen, Käufe, Lagerorte und Sets nur noch für die gezeigten Figuren,
  nicht mehr für die ganze Sammlung; die Abfrage braucht noch rund ein Drittel der Zeit.
- Erster grosser Import von Einzelteilen oder Minifiguren: Die Dauer für die Käufe wuchs mit dem
  Quadrat ihrer Zahl; 10 000 davon brauchten 12 s in einem Trigger, jetzt 0,4 s (Migration 0281).

### Sicherheit

- Sitzungen und zweiter Faktor erreicht der Web-Prozess nur noch über
  Datenbankfunktionen (0171), Zeilenschutz mit `FORCE` (0172), getrennte Startsperren
  (`DB_ALLOW_*`), Anfragesignatur ab 2027-02-01, im Browser angelegte Tokens höchstens 30 Tage, Geräteschlüssel im Anmelde-
  Request, `REQUIRE_SECOND_FACTOR=all` als Vorgabe, `HSTS_PRELOAD`, Ratenbegrenzung je IP vor den
  Anmeldepfaden, eigene CSP für den Bild-Proxy, ZAP-Lauf mit Anmeldung, Jobs-Systemrolle ohne
  `BYPASSRLS`, Gastseite der Freigaben nur über Funktionen (0220), Web-Systemrolle ohne jede Policy
  `USING (true)`: Konten, Zugänge, Geräte, Haushalt und Aufträge nur über Datenbankfunktionen, Listen
  für Verwalter mit Nachweis in der Datenbank (0221–0225), kein stiller neuer Datenschlüssel,
  Kontoschranke und Token-Sperre über alle Web-Prozesse, nur JSON-Rümpfe, CSP auf Caddys eigenen
  Antworten, abgeschaltete Schutzschichten nur mit `PROTECTION_OFF_CONFIRMED`, endgültiges Löschen
  immer mit Step-up, Datenschlüssel als Docker-Secret, CSP ohne `blob:`, ein neuer Freigabe-Link
  beendet die Gastsitzungen des alten (UPGRADE.md, „Brechende Schritte je Fassung“).

## [1.0.0] - 2026-12-17

Erste Fassung mit semantischer Nummer. Ab hier zählen `package.json`, `compat.json` und
UPGRADE.md in Fassungen; die Startseite nennt weiter den Bau (Commit), `GET /api/v2/health`
dazu die Fassung (`release`).

- Stand: Web-App (Sammlung, Teile, Minifiguren, Wunschliste, Preise und Gutscheine, Haushalt,
  Freigaben, Anleitungen) und Android-App gegen `/api/v2`; Betrieb mit Docker Compose,
  signierten Images, eigener CA oder Let's Encrypt, getrennten Datenbankrollen und
  verschlüsselter Sicherung.
- Jeder Ausweichweg für eine frühere Fassung (deutsche Variablennamen, `ROLE=beides`,
  alte Sitzungsfelder, bcrypt-Hashes, v1-Geheimnisse, doppelte Vertragsfelder …) steht in
  `compat.json` und entfällt spätestens mit 2.0.0.
- Die Migrationen 0001–0049 sind in `db/base.sql` gefaltet; unterstützt wird ein Update ab
  Migration 0050 (UPGRADE.md, „Stichtag Migration 0050“).
- `scripts/` ist geordnet (`checks/`, `generate/`, `ops/`); die Betriebsskripte laufen unter
  `scripts/ops/…`, der alte Pfad leitet bis 2.0.0 weiter.
- `.env.example` beginnt mit dem Pflichtteil (Host, Proxy davor, Images; Geheimnisse und CA über
  die Skripte); alles andere steht unter „Feineinstellungen“. `PG_POOL_MIN`, `PG_IDLE_MS`,
  `PG_CONN_MS`, `PG_IDLE_TX_MS` und `PG_LOCK_MS` sind feste Werte im Code; noch gesetzt nennt der
  Start sie, statt abzubrechen.
- Neu: `CONTRACT_SAMPLE_PERCENT` (Vorgabe 1): so viele Antworten prüft der Server nach dem Senden
  gegen den Vertrag und zählt Abweichungen (`contract_response_mismatch_total`). Logzeilen, die
  `app_logs` unter Last nicht mehr aufnimmt, zählt `app_logs_dropped_total`.

## Jüngste Fassung

- Konto → Passkeys: „Nur Passkey“ schaltet das Passwort für Anmeldung und Bestätigung ab, solange
  ein Passkey eingerichtet ist (Migration 0164). Die Android-App zeigt dann bei der Anmeldung mit
  Passwort die Codeabfrage und die Meldung des Servers; anmelden geht dort mit Passkey.
- **Betreiber:** `REQUIRE_SECOND_FACTOR=all` in `.env` verlangt von jedem Konto einen
  Code-Generator (oder „Nur Passkey“), bevor die Anwendung öffnet; Vorgabe bleibt `admins`.
- `scripts/ops/setup-secrets.sh` fragt bei einer neuen Installation, ob der Datenschlüssel als
  Docker-Secret entstehen soll (`DATA_KEY_SECRET=yes`), übernimmt einen vorhandenen Byte für Byte und
  trägt `COMPOSE_FILE` in `.env` ein. README und UPGRADE.md sagen ausdrücklich, `keys/` und
  `secrets/` aus Ordnersicherungen auszunehmen. Bestehende Installationen ändern sich nicht.
- Katalog und Set-Infos: Ein Set, das nur durch die Erfassung eines anderen Kontos in den Katalog kam
  (nicht in der Rebrickable-CSV), erscheint für andere Konten nicht mehr in `/sets/info`, Katalogliste,
  Jahresverteilung und Katalogdetail.
- Anmeldung: Als „bekannt“ (Ausnahme von Konto- und Adressbremse, Vorrang unter Last) gilt jetzt der
  Browser, der sich schon angemeldet hat (Geräte-Cookie), nicht mehr die Adresse. Ein Fremder hinter
  demselben Router oder Proxy trifft so auf die Bremse des Kontos. Jeder Browser verliert den Vorrang
  einmal bis zur nächsten Anmeldung.
- Registrierung: Die Mail „Benutzername schon vergeben“ geht serverweit höchstens zehnmal je Stunde
  hinaus; darüber bleibt sie still aus. Die Bremse je Zieladresse zählt `name+tag@` wie `name@`.
- **Betreiber:** Ein Prozess mit `ROLE=both` oder ohne `ROLE` startet im Betrieb nicht mehr; das Image
  gibt keine Rolle mehr vor. `compose.yaml` setzt `ROLE` je Dienst und braucht nichts. Eigene
  Compose-Dateien setzen `ROLE: web`/`ROLE: jobs`, ein bewusster Einzelprozess
  `ROLE_COMBINED_CONFIRMED=1`. `STRICT_ROLE` entfällt (UPGRADE.md, „Kombinierter Prozess“).
- Server-Verwaltung heisst in der Adresse jetzt `#/verwaltung`; alte Lesezeichen auf `#/einstellungen`
  führen weiter dorthin.
- „Mehr“ zeigt Preise und Gutscheine sowie Bestand und Werkzeuge, Preisalarme und Papierkorb zuerst;
  Konto, Haushalt und Android-App stehen im Menü unter dem Namen.
- Set-Detail: „Preise“ (Preisalarm, Preisverlauf) und „Anleitungen“ lassen sich zuklappen; der
  Preisalarm sagt beim Speichern, was gilt.
- Set erfassen: Kann der Server eine Nummer nicht prüfen, nennt der Hinweis den Grund (Rebrickable-
  Schlüssel fehlt, Abruflimit, keine Verbindung); Administratoren können den Schlüssel direkt eintragen.
- Die Web-App hat ein Manifest mit App-Icons und lässt sich auf den Startbildschirm legen; fehlende
  Dateien antworten mit 404 statt der Startseite.
- Import und Export liest auch BrickLink-Wanted-Listen (XML); das Importprotokoll zeigt Erfolg und
  Fehler mit Icon statt nur mit Farbe; Mehrzahl statt „Set(s)“; auf dem Telefon zoomt iOS nicht mehr
  in Eingabefelder; unter dem Kaufdatum steht das Datum in der App-Sprache.
- Neue Basis-Images (PostgreSQL, Caddy, Node) prüft Dependabot jetzt täglich. Ein solcher PR wird
  automatisch gemergt, sobald alle Prüfungen grün sind; danach starten CI und der Image-Bau von selbst.
  Die Freigabe `docker-hub` bleibt von Hand.
- Caddy: `klauspost/compress` auf 1.20.5 (CVE-2026-116591, HIGH).
- Ein Teil, das von Hand oder per CSV mit seiner BrickLink-Nummer erfasst wird, landet unter der
  Rebrickable-Nummer und bekommt Namen und Bild aus dem Katalog. Bestehende manuelle Teile stellt die
  Migration 0152 einmalig um, wenn die Zuordnung eindeutig ist.
- Der Balken „Keine Verbindung …“ steht ganz oben im Fenster; Kopfzeile und Leiste rücken darunter.
  Vorher blieb er beim Scrollen mitten auf der Seite stehen, sobald die Kopfzeile wegfuhr (grosser Zoom).
- Der Start (`daten-rechte`) berichtigt fremde Eigentümer jetzt auch unter `vouchers/` und `uploads/`,
  nicht nur bei Bildern und Anleitungen. Vorher scheiterte etwa „Nachholen nach dem Start“ mit
  `EACCES … vouchers/…pdf`.
- Die Sprungleisten in Konto, Hintergrundarbeiten und Einstellungen scrollen mit der Seite, statt
  oben festzukleben und beim Scrollen über dem Text zu liegen.
- Eine leere Bilddatei (abgebrochener Download) gilt als fehlend: Das Set-Bild kommt über den
  Bild-Proxy und wird vom Bildauftrag neu geholt, statt bei jedem Aufruf `[image-guard] 0 bytes read`
  zu melden.
- `BRICK_HOST` braucht es nur noch mit Caddy; mit `CADDY_ENABLED=0` startet Compose ohne den Wert.
- Alle Einstellungen gehen über `.env`; `compose.yaml` bleibt wie ausgeliefert. Neu weitergereicht
  werden unter anderem `IMG_USER_AGENT`, `TZ`, `ACQUISITION_TIME_ZONE`, Sitzungs- und
  Token-Fristen, HSTS, `PG_*` und die Ordner `APP_DATA_DIR`, `PG_DATA_DIR`, `SECRETS_DIR`,
  `CADDY_DIR`. Die Namen in `.env.example` sind englisch (`UPSTREAM_PROXY`,
  `CA_WITHOUT_NAME_CONSTRAINTS`, `BACKUP_AGE_RECIPIENTS` …); die deutschen gelten weiter
  (UPGRADE.md, „Alle Einstellungen in `.env`“).
- Betrieb hinter einem eigenen Proxy ohne Caddy: `CADDY_ENABLED=0`, dazu `BRICK_NETWORK_NAME`,
  `BRICK_SUBNET` und `PROXY_IP` in `.env` (README.md, „Eigener Proxy statt Caddy“).
- App-Anmeldungen schicken nur noch die Mail „Neue Anmeldung“ des neuen Geräts, nicht zusätzlich
  „Neuer App-Zugang“. Der Versand der Gerätemeldungen alle 2 Minuten hinterlässt bei Erfolg keine
  Zeile mehr im Auftragsprotokoll; Fehler bleiben sichtbar.
- Mail „Neue Anmeldung“, wenn sich ein neues Gerät anmeldet (Browser ohne bekanntes
  Geräte-Cookie `__Host-device`, jedes neue App-Token ausser einer Erneuerung), mit „Das war ich
  nicht – Konto sperren“. Die Datenbank legt die Meldung an (Migration 0151), der Dienst `jobs`
  schickt höchstens eine Mail je Konto und Stunde; der Web-Prozess kann sie nicht unterdrücken.
  Ohne Mailserver steht sie im Verwaltungsprotokoll (UPGRADE.md, „Diese Fassung“).
- Gutscheine aufdecken (PIN, PDF, Export) verlangt einmal einen Nachweis (Passkey, Passwort oder
  zweiter Faktor) und bleibt dann 5 Minuten ohne Gutscheinschritt offen, höchstens 30 Minuten. Das
  erste Aufdecken je Zugang meldet eine Hinweis-Mail. App-Zugänge ohne Geräteschlüssel bekommen
  denselben Dialog statt nur der Displaysperre.
- Bild-Proxy: CDN-Abrufe warten je Konto in einer Schlange (sechs gleichzeitig, neueste zuerst)
  statt nach 240 je Minute mit 429 abzubrechen; Vorgabe `IMAGE_FETCHES_PER_MINUTE` jetzt 1200,
  `Retry-After` in Sekunden. Wer aus der vollen Schlange fällt, bekommt 503 mit `Retry-After: 2`.
- Datenschlüssel in `./keys/data-key` (Ordner einstellbar mit `DATA_KEY_DIR`) statt
  `./schluessel/datenschluessel`; der Dienst `schluessel` übernimmt die alten Namen und legt
  keinen neuen Schlüssel an, solange `./data` Daten enthält (UPGRADE.md#schluessel-ordner).
- PostgreSQL kommt als eigenes, signiertes Image mit dem Rollenskript
  (`POSTGRES_IMAGE`); nach den Migrationen richtet der Dienst `db-grants` die Rechte ein.
- `db/base.sql` reicht bis Migration 0151.
- Protokollzeile mit englischen Schlüsseln (`time`, `level`, `context`).
- `Idempotency-Key` gilt 72 Stunden, länger als die App wiederholt.
- Ein Startverbot (Superuser, Zeilenschutz umgangen) erscheint als eigene Meldung,
  ohne den Hinweis auf die Verbindungsdaten.
- Die Web-CI prüft die Suite in sechs Teilen parallel.

[Unreleased]: https://github.com/addict85/BrickInventory/compare/v2.2.0...HEAD
[2.2.0]: https://github.com/addict85/BrickInventory/compare/v2.1.0...v2.2.0
[2.1.0]: https://github.com/addict85/BrickInventory/compare/v2.0.0...v2.1.0
[2.0.0]: https://github.com/addict85/BrickInventory/compare/v1.0.0...v2.0.0
[1.0.0]: https://github.com/addict85/BrickInventory/commits/v1.0.0
