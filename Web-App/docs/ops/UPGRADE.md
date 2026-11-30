# Upgrade-Hinweise

Die Abschnitte stehen in der Reihenfolge, in der die Änderungen kamen; ein
Update über mehrere Fassungen geht sie der Reihe nach durch. Wie eine
Installation heute aussieht, steht in `README.md` („Docker“). Wo ein älterer
Abschnitt dem heutigen Verhalten widerspricht, steht dort
**„Überholt durch Abschnitt N“**.

Unterstützt wird ein Update ab Migration 0050 (Abschnitt 45). Eine solche
Installation hat die Abschnitte 1–12 schon hinter sich; sie und alles für
ältere Stände stehen in git (`git log -p -- Web-App/UPGRADE.md Web-App/docs/ops/UPGRADE.md`, vollständig
zuletzt in `fd6cf5e`).

## 13. Datenbankpasswort, TRUST_PROXY und verschlüsselte Gutscheine

> **Überholt durch Abschnitt 33:** Das Datenbankpasswort steht nicht mehr in
> `.env`, sondern in `./geheimnisse/db_password`.

- **`DB_PASSWORD` ist Pflicht.** `compose.yaml` hat keinen Ersatzwert mehr, und
  mit dem alten Beispielpasswort `brickinventory_secret` verweigert der Server
  in Produktion den Start. Bestehende Datenbank umstellen:
  ```
  docker compose exec postgres psql -U brickinventory -c "ALTER USER brickinventory PASSWORD 'neues-passwort'"
  echo DB_PASSWORD=neues-passwort >> .env
  docker compose up -d
  ```
- **`TRUST_PROXY=docker` gibt es nicht mehr.** Erlaubt sind nur feste Adressen
  oder kleine Netze; ohne Angabe gilt Loopback. Ein Reverse-Proxy im
  Compose-Netz bekommt eine feste Adresse (`ipv4_address: 172.28.73.10`) und
  genau diese kommt in `.env`. Das Netz `brickinventory-net` hat dafür jetzt
  das feste Subnetz `172.28.73.0/24`; bei einer Fehlermeldung zum Netz einmal
  `docker compose down` und wieder `up -d`.
- **Gutschein-PDFs** unter `data/vouchers/` werden beim ersten Start einmalig
  mit dem Datenschlüssel (`data/.datenschluessel` oder `DATA_KEY`) verschlüsselt.
  Eine Sicherung von `data/` ohne diesen Schlüssel kann sie nicht mehr lesen.
- **Konto löschen** entfernt jetzt auch `data/uploads/<id>/` und
  `data/vouchers/<id>/`. Verwaiste Ordner früher gelöschter Konten bitte von
  Hand entfernen.

## 14. HTTPS mit Caddy, Token-Scopes und Passkeys

Die App ist nach aussen nur noch über **Caddy** (HTTPS) erreichbar; Port 3000
wird nicht mehr veröffentlicht.

### Umstieg

1. In `.env` den Namen oder die IP-Adresse des Servers eintragen:
   ```
   echo BRICK_HOST=nas.example.lan >> .env
   ```
   Ohne `APP_BASE_URL` gilt `https://BRICK_HOST`. Wer `APP_BASE_URL` gesetzt
   hat, stellt sie auf `https://…` um (bisher meist `http://…:3000`).
2. Hatte `.env` `TRUST_PROXY` leer oder `APP_BIND` gesetzt: beides entfernen.
   Ein eigener Reverse-Proxy auf einem anderen Rechner bleibt möglich — dann
   `TRUST_PROXY` auf dessen Adresse und den Dienst `caddy` weglassen.
3. `docker compose up -d --build`. Caddy legt beim ersten Start seine CA unter
   `./caddy/data/` an (Wurzel 10 Jahre gültig). Port 443 und 80 müssen frei sein.
   **Überholt durch Abschnitt 32 und 33:** Caddy startet nur noch mit der
   eigenen, auf `BRICK_HOST` beschränkten CA (`scripts/setup-ca.sh`),
   mit `BRICK_TLS=acme` oder ausdrücklich `CA_OHNE_NAMENSBESCHRAENKUNG=ja`.
4. Das Wurzelzertifikat auf die Geräte bringen (unten).
5. Die Android-App einmal neu verknüpfen (QR-Code): Erst dann kennt sie den
   Fingerabdruck und die https-Adresse. Bis dahin meldet sie sich mit dem
   alten Token über `http://…:3000` an — die Adresse gibt es nicht mehr.

`./caddy/` gehört in die Sicherung: Geht die CA verloren, legt Caddy eine neue
an, und jedes Gerät braucht das neue Wurzelzertifikat und die App einen neuen
QR-Code.

<a id="wurzelzertifikat"></a>

### Das Wurzelzertifikat auf Geräte bringen

Caddy legt es unter `./caddy/data/caddy/pki/authorities/local/root.crt` ab.
Die Web-App bietet es nur unter `https://<BRICK_HOST>/ca.crt` an (seit
Abschnitt 63; `http://` leitet dorthin um). Ein Gerät ohne die Wurzel zeigt dort
einmal eine Zertifikatswarnung; sie bestätigen („Weiter“, „Risiko akzeptieren“),
dann kommt die Datei. Diese Verbindung ist so wenig vertrauenswürdig wie HTTP:
Vor dem Installieren den Fingerabdruck vergleichen; auf dem Server:

```
openssl x509 -in caddy/data/caddy/pki/authorities/local/root.crt -pubkey -noout \
  | openssl pkey -pubin -outform der | openssl dgst -sha256 -binary | base64
```

Derselbe Wert steht in der Web-App unter Einstellungen → Sicherheit
(„Server-Zertifikat“) und als `fp` im QR-Code der App.

- **Windows:** Datei öffnen → „Zertifikat installieren“ → „Lokaler Computer“
  → „Vertrauenswürdige Stammzertifizierungsstellen“.
- **macOS:** Datei öffnen (Schlüsselbundverwaltung, System) → Zertifikat
  doppelklicken → „Vertrauen: Immer vertrauen“.
- **Linux:** `sudo cp brickinventory-ca.crt /usr/local/share/ca-certificates/ && sudo update-ca-certificates`;
  Firefox hat einen eigenen Speicher (Einstellungen → Zertifikate → Importieren).
- **Android:** Einstellungen → Sicherheit → Verschlüsselung & Anmeldedaten →
  Zertifikat installieren → CA-Zertifikat. Für die BrickInventory-App nicht
  nötig, nur für den Browser: Die App pinnt den Fingerabdruck aus dem QR-Code
  (`fp`) und braucht keine systemweite Installation. Eine im System
  installierte Wurzel gilt für jede Adresse — wer nur die App nutzt, lässt sie
  besser weg.
- **iOS/iPadOS:** Datei in Safari laden → Einstellungen → Profil installieren;
  danach Allgemein → Info → Zertifikatsvertrauenseinstellungen → einschalten.

Das Wurzelzertifikat gilt auf dem Gerät für **jede** Adresse. Der Schlüssel
dazu liegt nur in `./caddy/data/` (nur für root lesbar) — dieses Verzeichnis
wie ein Passwort behandeln.

### Tokens

- Bestehende Tokens behalten ihre Rechte (Scope `voll`), laufen aber spätestens
  **90 Tage nach dem Update** ab, wenn sie nicht benutzt werden; jede Nutzung
  schiebt die Frist nach. Auch bisher „unbegrenzte“ Tokens bekommen diese Frist.
- Neue Tokens haben ohne ausdrücklichen Wunsch Scope `app`: keine
  Verwalterrechte, auch nicht für ein Verwalterkonto. QR-Codes geben immer
  `app`. Verwalterfunktionen der App brauchen eine Anmeldung mit Passwort und
  `scope: "voll"`.
- `TOKEN_IDLE_DAYS=0` gibt es nicht mehr (Startfehler). „Unbegrenzt“ gibt es
  nur beim QR-Code, nur über HTTPS, und der Token muss alle 60 Tage getauscht
  werden (die App tut das selbst).
- Die Geräteliste (Einstellungen → Konto) zeigt Scope, letzte Nutzung,
  Adressbereich und Ablauf; jeder Eintrag ist einzeln widerrufbar.

### Passkeys

Passkeys lassen sich im Konto einrichten und auf der Anmeldeseite ohne
Passwort benutzen; mit eingeschaltetem zweitem Faktor ersetzen sie den Code.
Sie brauchen HTTPS und einen **Namen** in `APP_BASE_URL` (keine IP-Adresse);
wechselt der Name, gelten die bisherigen Passkeys nicht mehr.

## 15. Ein Web- und ein Job-Prozess; Hintergrundarbeit als Aufträge

**Was sich ändert**

- Der Server startet keinen Cluster mehr (ein Worker je Kern, Primärwahl über
  eine Datenbanksperre). Stattdessen gibt es **zwei Rollen**, gewählt mit
  `ROLLE`: `web` beantwortet Anfragen, `jobs` arbeitet die Hintergrundarbeit
  ab, `beides` (Vorgabe) tut beides in einem Prozess.
- `compose.yaml` startet dafür den Dienst `app` mit `ROLLE: web` und einen
  neuen Dienst **`jobs`** aus demselben Bau mit `ROLLE: jobs`. Beide hängen
  `./data` ein; der Dienst `jobs` hat keinen Port.
- **Alle Hintergrundarbeit steht als Auftrag in der Tabelle `auftraege`**:
  Preise, Anleitungen, Brickset-Wiedervorlage, Bilder, PDF, CSV-Import,
  Katalogabgleich, Aufräumen. Zeitpläne (täglich 03:00 Katalog, Preise im
  eingestellten Intervall, stündliches und tägliches Aufräumen) sind
  geplante Aufträge mit einem Termin. Die Verwaltung zeigt sie unter
  „Monitoring → Hintergrundarbeiten“ mit Abbrechen, Wiederholen, Jetzt und
  Leeren.
- `WEB_WORKERS` wird nicht mehr ausgewertet. Steht es noch in der eigenen
  `compose.yaml`, meldet der Start einen Hinweis; die Zeile kann weg.

**Was beim Update geschieht**

- Migration 0082 erweitert `auftraege` (Spalten `faellig_ab`, `frist_bis`,
  `gestartet`, `fortschritt`, Status `abgebrochen`) und legt
  `auftrag_pausen` an.
- Migration 0083 übernimmt die alten Warteschlangen und entfernt sie:
  - `instruction_queue` → Aufträge `anleitung` (wartende, erledigte und
    gescheiterte);
  - `brickset_retry_queue` → Aufträge `brickset`, fällig um 04:00 des
    vorgemerkten Tages, Versuchszähler übernommen;
  - `pdf_auftraege` → der Status steht im PDF-Auftrag; ein PDF, das während
    des Updates lief, endet als Fehler und wird neu angefordert;
  - `csv_import_jobs` heisst jetzt `import_stand` (Importstand je Konto,
    keine Warteschlange).
  `image_wanted` bleibt: Es ist der Bildbedarf (Daten), abgearbeitet von
  einem einzigen Auftrag `bildbedarf`.
- Migriert wird wie bisher nur einmal unter einer Datenbanksperre: Starten
  `app` und `jobs` gleichzeitig, wartet der zweite.

**Was zu tun ist**

1. Eine eigene `compose.yaml` mit der neuen vergleichen und den Dienst `jobs`
   übernehmen. Was beim Dienst `app` zusätzlich gesetzt ist (`DATA_KEY`, `TZ`,
   `ERFASSUNG_ZEITZONE`, `PG_*`, `IMG_USER_AGENT`, `APP_BASE_URL`), gehört beim
   Dienst `jobs` genauso hin — sonst entschlüsselt er die gespeicherten API-Schlüssel nicht
   oder rechnet in einer anderen Zeitzone.
2. `docker compose up -d --build`. Danach unter „Monitoring“ prüfen, dass
   keine Warnung „Kein Job-Prozess meldet sich“ steht.
3. Wer bewusst nur einen Container betreiben will, lässt `jobs` weg und setzt
   bei `app` `ROLLE: beides` (oder lässt `ROLLE` ganz weg).

**Zurück auf die alte Fassung**

Die alten Tabellen sind nach Migration 0083 entfernt. Eine Rückkehr geht nur
über die Sicherung, die der Server vor offenen Migrationen anlegt
(`scripts/backup.sh`, README „Sicherung“).

## 16. Mailserver: Zertifikat immer geprüft

Die Einstellung „Zertifikat des Mailservers nicht prüfen“ (`smtp_insecure_tls`)
entfällt; die Verbindung zum Mailserver wird immer geprüft. Wer sie gesetzt
hatte, sieht beim Start eine Warnung im Log und unter Einstellungen → E-Mail
einen Hinweis. Ohne Eintrag schlägt der Versand an einen Server mit selbst
signiertem Zertifikat mit einer Meldung fehl, die sagt, was fehlt.

- **Zertifikat (PEM)**: das selbst signierte Zertifikat des Mailservers oder
  seine eigene CA. Es ersetzt für SMTP die Liste der öffentlichen CAs.
- **SHA-256-Fingerabdruck** (optional): nagelt genau ein Zertifikat fest; bei
  Abweichung bricht der Versand ab. Mit Fingerabdruck entfällt der Abgleich
  des Hostnamens, etwa wenn der Server über seine IP erreicht wird. Nach einem
  Zertifikatswechsel ist er neu einzutragen.

Abrufen lassen sich beide mit

```
openssl s_client -connect mail.example:465 </dev/null 2>/dev/null | openssl x509 > smtp.pem
openssl x509 -in smtp.pem -noout -fingerprint -sha256
```

(für Port 587 zusätzlich `-starttls smtp`). Das Speichern verlangt wie jede
Änderung am Mailserver das Verwalterpasswort.

## 17. Gesundheitsprüfung: `live` und `ready`

- `GET /api/v1/health/live` antwortet `{"status":"ok"}`, solange der Prozess
  läuft — ohne Datenbank.
- `GET /api/v1/health/ready` fragt die Datenbank (`SELECT 1`) und antwortet
  sonst **503** `{"status":"unavailable"}`. Der Healthcheck in `compose.yaml`
  zeigt jetzt hierher; eine eigene Überwachung sollte das auch tun.
- `GET /api/v1/health` liefert ohne Anmeldung nur noch `status`; Startzustand,
  Pool und Laufzeit sieht nur ein Verwalter.

## 18. Sitzungscookie mit `__Host-`-Präfix

- **Nach dem Update sind alle Browser einmal abgemeldet.** Das Sitzungscookie
  heisst nicht mehr `connect.sid`, sondern mit HTTPS `__Host-bim.sid` (nur
  über HTTPS, gilt für die ganze Adresse, keine Subdomain kann es setzen oder
  überschreiben) und ohne HTTPS (`COOKIE_SECURE=0`) `bim.sid`. Ein altes
  `connect.sid` wird nicht mehr gelesen; einfach neu anmelden. Die
  Android-App meldet sich mit Token an und ist nicht betroffen. Wer in einem
  eigenen Proxy oder Monitoring den Namen `connect.sid` verwendet, stellt ihn um.
- Abmelden löscht das Cookie jetzt auch im Browser, statt nur die Sitzung
  in der Datenbank zu beenden.

## 19. Gutscheinnummern verschlüsselt

- **Gutscheinnummern** liegen jetzt wie die PINs verschlüsselt in der
  Datenbank (Migration 0087). Der erste Start schlüsselt den Bestand um, bevor
  er Anfragen annimmt; danach nimmt die Datenbank keine Nummer im Klartext
  mehr an. Doppelte erkennt ein HMAC (`nummer_suche`), dessen Schlüssel aus
  dem Datenschlüssel abgeleitet ist. Ohne `data/.datenschluessel` bzw.
  `DATA_KEY` sind nach einer Wiederherstellung damit auch die Nummern
  verloren — den Schlüssel getrennt sichern (Abschnitt 13, `backup.sh`).
- Die Kopien `vor_migration_*`, die der Start vor Migrationen anlegt,
  enthielten Nummer und PIN im Klartext. Der Start verschlüsselt sie dort
  ebenfalls; mit dem Datenschlüssel bleiben sie lesbar. Sicherungen von vor
  dem Update (`backups/db_*.sql.gz`) enthalten die Nummern weiter im
  Klartext: nach einem geglückten Update löschen oder wie den Schlüssel
  verwahren.

## 20. Mailserver nur noch verschlüsselt (STARTTLS)

Ohne „SSL/TLS" (Port 465) verlangt der Versand jetzt STARTTLS ab TLS 1.2.
Bietet der Mailserver auf Port 25/587 kein STARTTLS an, bricht der Versand
ab, bevor Benutzername und Passwort gesendet werden; Einstellungen → E-Mail →
„Test" sagt das. Abhilfe: Port 465 mit „SSL/TLS" wählen oder STARTTLS am
Mailserver einschalten. Ein Mailserver ohne jede Verschlüsselung wird nicht
mehr unterstützt — Passwort und Rücksetzlinks gingen sonst lesbar durchs Netz.

<a id="datenschluessel-ort"></a>

## 21. Datenschlüssel ausserhalb von `data/`

Der Schlüssel für die verschlüsselten Werte in der Datenbank (API-Schlüssel,
SMTP-Passwort, Gutscheine, zweiter Faktor) lag in `data/.datenschluessel` —
also in jeder Sicherung von `data/` und auf demselben Datenträger wie die
Bilder. `compose.yaml` hängt jetzt `./schluessel` nach `/app/schluessel` ein
und setzt `DATA_KEY_FILE=/app/schluessel/datenschluessel`; eine neue
Installation legt den Schlüssel dort beim ersten Start an.

**Eine bestehende Installation läuft ohne Zutun weiter**: Der Start nimmt
`data/.datenschluessel` und warnt bei jedem Start. Umzug:

```
docker compose down
mkdir -p schluessel
mv data/.datenschluessel schluessel/datenschluessel
docker compose up -d
```

Stehen beide Dateien mit verschiedenem Inhalt da, startet der Server nicht und
nennt beide Pfade — dann die Datei behalten, die vorher in `data/` lag.
`DATA_KEY` geht weiterhin allen Dateien vor. Wer lieber ein Docker-Secret
nimmt, setzt `DATA_KEY_FILE` auf dessen Pfad (z. B. `/run/secrets/datenschluessel`).

`scripts/backup.sh` nimmt den Schlüssel nie ins Archiv; mit
`BACKUP_SCHLUESSEL_ZIEL=/anderer/ort` legt es ihn getrennt dort ab.
`restore.sh` sucht ihn unter `schluessel/` (und noch unter `data/`).

## 22. Geheimnisse an ihren Ort gebunden (Format v2)

Verschlüsselte Werte tragen jetzt das Präfix `v2:` (Gutschein-PDFs: Kopf
`BIENC2`). Neu ist der Kontext: Spalte, Konto und Zeile gehen als zusätzlich
authentifizierte Daten in AES-GCM ein. Ein Geheimtext, den jemand mit
Schreibzugriff auf die Datenbank in ein anderes Konto oder eine andere Zeile
kopiert, lässt sich dort nicht mehr lesen.

- **Der erste Start schlüsselt den Bestand um**, bevor er Anfragen annimmt
  (Migration 0088, dann `startup/database.ts`): API-Schlüssel und
  SMTP-Passwort, TOTP-Geheimnisse, Gutscheinnummern und -PINs (auch in den
  Kopien `vor_migration_*`), gespeicherte Antworten der Idempotency-Keys und
  die Gutschein-PDFs unter `data/vouchers/`. Das Protokoll meldet die Zahl.
- Danach liest der Server nur noch `v2`. Klartext oder `v1`, der später in
  die Tabelle geschrieben wird, gilt als nicht lesbar (Warnung im Protokoll);
  ein Neustart schlüsselt ihn wieder um.
- Eine Sicherung von vor dem Update lässt sich weiter einspielen: Der nächste
  Start schlüsselt sie um. Ohne den Datenschlüssel bleibt sie unlesbar wie
  bisher.

## 23. Der App-Container sieht den Schlüssel der CA nicht mehr

`compose.yaml` hängte Caddys Ordner `pki/authorities/local` samt `root.key` in
die App ein. Jetzt kopiert Caddys Start allein `root.crt` in das Volume
`ca-wurzel` (alle 5 s, nur bei Änderung); die App hängt nur dieses ein und
liest `CA_ZERTIFIKAT=/caddy-ca/root.crt`. Ein Datei-Mount von `root.crt` wäre
kürzer, scheitert aber beim ersten Start: Fehlt die Datei noch, legt Docker an
ihrer Stelle ein Verzeichnis an.

Nichts zu tun ausser die neue `compose.yaml` zu übernehmen und
`docker compose up -d` — die CA in `./caddy/data/` bleibt dieselbe, Geräte und
QR-Codes gelten weiter. Wer `compose.yaml` angepasst hat: Die Zeile
`./caddy/data/caddy/pki/authorities/local:/caddy-ca:ro` bei `app` ersetzen,
`command:` und das Volume bei `caddy` und `volumes: ca-wurzel:` übernehmen.

## 24. Passwortregel und Registrierung

- **Passwörter**: mindestens 8 Zeichen, höchstens 72 Byte (bcrypt las bisher
  nur die ersten 72 und schnitt den Rest still ab; Umlaute zählen doppelt),
  und nicht auf der mitgelieferten Liste häufiger und aus Datenlecks bekannter
  Passwörter (`src/infra/common-passwords.txt`, keine Netzabfrage) und
  nicht gleich dem Benutzernamen. Gilt für Registrierung, Ändern,
  Zurücksetzen, Konto anlegen und Passwort setzen durch den Verwalter.
  Bestehende Passwörter bleiben gültig; die Regel greift beim nächsten Setzen.
- **`ADMIN_PASSWORD`** wird beim ersten Start nur übernommen, wenn es die
  Regel erfüllt; sonst legt der Server ein zufälliges Startpasswort an
  (Protokoll), das beim ersten Login zu ändern ist.
- **Registrierung**: Ein schon vergebener Benutzername ergibt dieselbe
  Antwort wie eine erfolgreiche Registrierung; die angegebene Adresse bekommt
  eine Mail „Benutzername schon vergeben". So lässt sich ohne Postfach nicht
  mehr abfragen, welche Konten es gibt.

## 25. Konto und Anmeldung gehärtet

**Vor dem Update prüfen — Benutzernamen**: Migration 0090 legt einen
eindeutigen Index auf `lower(username)`. Gibt es zwei Konten, deren Namen
sich nur in Gross-/Kleinschreibung unterscheiden, bricht der Start mit den
Namen ab; geändert wird nichts. Vorher nachsehen:

```
docker compose exec postgres psql -U brickinventory -c \
  "SELECT lower(username), string_agg(username || ' (id ' || id || ')', ', ')
     FROM users GROUP BY 1 HAVING COUNT(*) > 1"
```

Je Paar eines umbenennen (`UPDATE users SET username = '…' WHERE id = …`),
dann starten.

**`APP_BASE_URL` ist Pflicht für Links in Mails** — auch ausserhalb von
`NODE_ENV=production`. Ohne sie wird die Adresse nicht mehr aus `Host` oder
`X-Forwarded-Host` abgeleitet: Bestätigungs- und Rücksetzmails gehen ohne
Link bzw. gar nicht, der Start warnt. `compose.yaml` setzt sie schon
(`https://${BRICK_HOST}`). Der Hinweis in §2 („ohne sie stammt der Host aus
dem Request-Header") gilt nicht mehr.

Was sich für Nutzer und Clients ändert:

- **Zweiter Faktor**: Ein neuer Passkey (`POST /auth/passkey/registrieren/optionen`,
  Feld `code`) und das Einlösen einer Haushaltseinladung
  (`POST /settings/household/redeem`, Feld `faktor_code`) verlangen bei
  aktivem TOTP zusätzlich einen Code. Das Bestätigen der TOTP-Einrichtung
  zählt falsche Codes wie jede andere Prüfung (Sperre nach fünf).
- **Wiederherstellungscodes** sind jetzt 16 Zeichen (`xxxx-xxxx-xxxx-xxxx`).
  Bestehende zehnstellige Codes gelten weiter, bis sie verbraucht sind;
  empfohlen ist, im Konto einmal „Neue Codes" zu erzeugen. Codefelder in Web
  und App nehmen 24 Zeichen an.
- **Passwort zurücksetzen** (per Mail) widerruft zusätzlich alle Passkeys.
  Der Passwortwechsel im Profil beendet wie bisher alle Sitzungen und
  Tokens; Passkeys nur, wenn „Auch alle Passkeys entfernen" angekreuzt ist
  (`passkeys_widerrufen: true`).
- **Hinweis-Mails** bei neuem Passkey, Passwortwechsel und -rücksetzung —
  nur mit eingerichtetem Mailserver, ohne Link. Sie nennen die Hauptkonten,
  die die Sammlung sehen.
- **Passwort vergessen**: höchstens ein Link je Konto und 15 Minuten; jede
  Antwort dauert mindestens 400 ms.
- **Startpasswort**: Solange `must_change_password` gesetzt ist, antwortet
  die API ausser auf `change-password` und `logout` mit 403
  `passwort_wechsel_noetig`; die Weboberfläche zeigt dann die Maske zum
  Wechseln. `GET /auth/me` meldet `user.mustChangePassword`.
- **Verwalter legt Konto an**: Ein Name, der sich nur in der Schreibweise
  von einem bestehenden unterscheidet, ergibt 409 `benutzername_vergeben`.
- **„Alle meine Daten löschen"** (`DELETE /api/v1/bestand`) verlangt
  `password`.
- **Protokoll**: Mailadressen erscheinen in `app_logs` nur noch maskiert
  (`m…@example.org`); voll nur mit `MAIL_KONSOLE_MIT_TOKEN=1` (Entwicklung).

## 26. Abrufe nach aussen, Bild-Proxy und Eingabeprüfung

- **Bild-Proxy-Cache neu geschlüsselt**: Bei `cdn.rebrickable.com`,
  `images.brickset.com` und `img.bricklink.com` zählt der Anfrageteil
  (Zeitstempel) nicht mehr. Bestehende Einträge unter `data/img_proxy_cache/`
  werden dadurch einmal neu geholt; die alten fallen nach 30 Tagen oder über
  den Deckel weg. Wer sofort Platz will: Ordner leeren, er füllt sich wieder.
- **Neue Variablen** (`.env.example`):
  `BILD_CACHE_MAX_MB` (Vorgabe 2048) deckelt den Cache, älteste Nutzung zuerst;
  `BILD_ABRUFE_JE_MINUTE` (Vorgabe 240) begrenzt CDN-Abrufe je Konto, darüber
  antwortet der Proxy 429 (Cache-Treffer zählen nicht).
- **Antworten des Bild-Proxys** tragen `Cache-Control: private`; ein geteilter
  Zwischenspeicher vor Caddy hält sie nicht mehr.
- **Eingaben** werden im Betrieb gegen den API-Vertrag geprüft: Ein Feld mit
  falschem Typ, zu langem Text oder ein wiederholter Abfrageparameter ergibt
  400 mit `code: "eingabe_ungueltig"` statt eines 500. Grenzen der Kontofelder:
  Vor-/Nachname 100, E-Mail 254, Benutzername 64 Zeichen.
- **HSTS** setzt der Server nur noch bei `req.secure`, also hinter dem in
  `TRUST_PROXY` genannten Proxy oder bei direktem TLS. Wer ohne
  `NODE_ENV=production` hinter Caddy betreibt, bekommt die Kopfzeile von der
  App nicht mehr (Caddy kann sie selbst setzen).
- **Image**: `.env`, `.env.*` und `backups/` gehören nicht mehr zum
  Build-Kontext; `backups/` steht in `.gitignore`.
- **PDF.js** kommt aus `pdfjs-dist` (exakte Fassung in `package.json`). Nach
  einem Update `npm run build:frontend` laufen lassen; das kopiert die Dateien
  nach `public/vendor/pdfjs/`.

## 27. Runde 4 – Daten: Blickfeld, Mails, Fehlertexte

- **Set-Bilder und Anleitungen nur im eigenen Blickfeld.** `/images/sets/…`
  liefert nur Bilder zu Sets in Bestand, Merkliste oder Preisalarmen des
  eigenen Haushalts aus, `/data/instructions/…` nur Anleitungen zu Sets im
  Bestand; alles andere antwortet 404 wie eine fehlende Datei. Teile- und
  Figurenbilder bleiben für jedes Konto offen. Katalog, `/sets/info` und
  `/sets/barcode` nennen `image_local` für fremde Sets nicht mehr; Web und App
  nehmen dann `image_url` über den Bild-Proxy. An Clients ändert sich nichts.
  Ein Verwalter sieht fremde Set-Bilder ebenfalls nicht mehr über `/images/`.
- **Mails**: Bestätigungs-, Rücksetz- und „Benutzername vergeben“-Mail grüssen
  ohne Namen („Hallo,“). Vor-/Nachname dürfen keine Steuerzeichen und keine
  Webadressen enthalten (400 `name_ungueltig`). Ohne SMTP zeigt die Konsole
  den Link, den der Server erzeugt hat, nicht mehr die erste URL im Text.
- **Neue Drosseln**: Registrierung 3/h und „Passwort vergessen“ 3/h je
  Zieladresse (zusätzlich zu 5/h je IP); Teile-Import 30/h je Konto;
  Währungswechsel 5/h je Konto. Die Zähler stehen wie die übrigen in
  `rate_limit_attempts` (Schlüssel `register-ziel|…`, `forgot-ziel|…`,
  `teile-import|…`, `waehrung|…`; Adressen nur als Hash).
- **Haushaltswährung**: Nur das Hauptkonto ändert sie; ein Unterkonto bekommt
  403 `waehrung_nur_hauptkonto`. Ein Konfig-Import eines Unterkontos mit
  anderer Währung scheitert daran ebenso.
- **Teile-Import** (`POST /api/v1/sets/:setNumber/parts`) nur für Sets im
  Blickfeld (sonst 404 `set_nicht_gefunden`).
- **Fehlertexte**: Erfassungsstrom und CSV-/XML-Importe melden unbekannte
  Fehler als `interner_fehler`; die Einzelheiten stehen im Protokoll
  (`[weiter-trotz-fehler] …`).
- **PDF-Teileliste**: Der Auftrag nimmt jetzt wirklich grössere Listen an
  (bis 4 MB, vorher griff trotz anderslautender Angabe die allgemeine Grenze
  von 256 KB). Ein vorgeschalteter Proxy mit kleinerem `max body` muss für
  `/api/v1/sets/partslist-pdf` mindestens 4 MB erlauben (Caddy begrenzt nicht).

## 28. Runde 4 – Härtung

- **Migration 0091** legt `users.sitzungs_version` an (läuft beim Start von
  selbst). Bestehende Browser-Sitzungen bleiben gültig. Wer Zugänge beendet
  (Passwort setzen/ändern/zurücksetzen, Sperren, Rollenwechsel, Konto löschen,
  „andere Sitzungen beenden“, zweiten Faktor einschalten), erhöht die Version;
  alte Sitzungen des Kontos enden dann sicher, auch wenn eine gleichzeitige
  Anfrage sie zurückschreibt.
- **pgweb verlangt eine Anmeldung**: `PGWEB_PASSWORD` (und optional
  `PGWEB_USER`, Vorgabe `pgweb`) in `.env` setzen, sonst startet
  `docker compose --profile tools up -d pgweb` nicht (Meldung in
  `docker compose logs pgweb`). Der Browser fragt dann nach Benutzer und
  Passwort. Für den normalen Betrieb ohne Profil ändert sich nichts.
- **Zweiter Faktor für heikle Änderungen**: Bei aktivem TOTP verlangen
  `POST /api/v1/auth/change-password`, `DELETE /api/v1/auth/passkeys/:id` und
  `PUT /api/v1/auth/profile` mit neuer E-Mail zusätzlich `code` (TOTP oder
  Wiederherstellungscode). Ohne `code`: 400 `zweiter_faktor_noetig`; falsch:
  400 `zweiter_faktor_falsch`. Die Weboberfläche fragt nach. Ältere Fassungen
  der Android-App können das Passwort eines Kontos mit zweitem Faktor erst
  nach ihrem Update wieder ändern.
- **Verwalter-E-Mail**: Eine neue Adresse des Verwalters gilt erst nach dem
  Bestätigungslink als bestätigt (wie bei allen Konten). Die Anmeldung des
  Verwalters hängt nicht daran.
- **Drosseln je Adresse**: IPv6-Clients aus demselben /64 teilen sich die
  Grenzen (Registrieren, Passwort vergessen, QR-Anmeldung, Anmeldung …) –
  viele Geräte hinter einem IPv6-Anschluss zählen also gemeinsam, wie hinter
  einer IPv4-Adresse.
- **Abrufe nach aussen**: Hosts werden exakt geprüft; Adressen mit eigenem
  Port oder `benutzer@` werden abgelehnt. Unterdomänen sind nur noch für
  `lego.com` erlaubt (Anleitungs-PDFs). Gespeicherte Bildadressen anderer
  Unterdomänen (etwa ein altes `m.rebrickable.com`) lädt der Proxy nicht mehr.
- **Wiederherstellen**: `scripts/restore.sh` prüft das data-Archiv vorher
  (`scripts/check-archive.sh`): nur Dateien und Ordner unter `data/`, keine
  Verknüpfungen, kein `..`. Archive von `scripts/backup.sh` erfüllen das.
- **Image von Hand bauen** (Workflow `Web-App`, `workflow_dispatch`): Der
  zusätzliche Tag muss die Docker-Tag-Form haben (Buchstaben, Ziffern,
  `_ . -`, höchstens 128 Zeichen), sonst bricht der Lauf ab.

## 29. Runde 5 – Sicherheit

- **Updates der Container-Images**: Dependabot schlägt jetzt auch neue Digests
  für Postgres, Caddy und pgweb in `compose.yaml` vor (wöchentlich). Ein
  solcher PR ist wie ein Update zu behandeln: lesen, mergen, auf dem Server
  `docker compose pull && docker compose up -d`. Der Sicherheitslauf meldet
  zusätzlich, wenn ein festgenagelter Digest hinter seinem Tag zurückliegt.
<a id="eigene-datenbankrolle"></a>

- **Eigene Datenbankrolle der App (Pflichtschritt)**: Bisher verband sich die
  App als `brickinventory`, und das ist der Superuser der Datenbank (wer die
  App übernimmt, könnte per `COPY … TO PROGRAM` Befehle im Datenbank-Container
  ausführen). Neu verbinden sich App, Jobs und pgweb als `brickinventory_app`
  ohne Superuser-Rechte; die Rolle besitzt Datenbank, Tabellen, Sequenzen,
  Sichten und Funktionen, die Migrationen laufen also weiter. Umstellung:
  1. In `.env` ein zweites, anderes Passwort eintragen:
     `echo "DB_APP_PASSWORD=$(openssl rand -hex 24)" >> .env`
     **Überholt durch Abschnitt 33:** heute `./geheimnisse/db_app_password`
     (`sh scripts/setup-secrets.sh`).
     (ohne den Wert bricht `docker compose up` mit einer Meldung ab).
  2. Wie gewohnt aktualisieren: `docker compose up -d --build`. Der neue,
     einmalige Dienst `db-rolle` startet nach der Datenbank, legt die Rolle an
     (oder setzt ihr Passwort und entzieht zu viele Rechte), übergibt ihr alle
     Objekte im Schema `public` und endet; erst danach starten App und Jobs.
     Daten werden dabei nicht verändert, nur Eigentümer.
  3. Prüfen: `docker compose logs db-rolle` endet mit „Rolle brickinventory_app
     ohne Superuser-Rechte besitzt die Datenbank“, und `docker compose logs app`
     zeigt keine Warnung „Die App verbindet sich als Superuser“.

  Neue Installationen bekommen die Rolle schon beim Anlegen der Datenbank
  (`postgres/app-role.sh` in `docker-entrypoint-initdb.d`). Sicherungen
  (`scripts/backup.sh`) laufen weiter als Superuser; `scripts/restore.sh`
  richtet nach dem Einspielen `db-rolle` erneut ein, damit auch ein älterer
  Dump wieder der App gehört. Rückweg: die alte `compose.yaml` verbindet sich
  wieder als Superuser und darf alles; die Rolle kann bleiben. Wer
  `DB_APP_PASSWORD` ändert, startet einfach `docker compose up -d` neu.
  Ohne Docker (eigenes PostgreSQL): das Skript einmal mit dem Superuser
  ausführen, z. B. `PGHOST=… PGUSER=postgres PGDATABASE=brickinventory
  DB_APP_PASSWORD=… sh postgres/app-role.sh` (psql ab 15), danach die App mit
  `PGUSER=brickinventory_app` starten.
- **Idempotenz ohne Passwörter**: Der Fingerabdruck einer Anfrage mit
  `Idempotency-Key` (24 h in der Tabelle `idempotenz`) war ein SHA-256 über
  den ganzen Rumpf, Passwörter eingeschlossen. Jetzt fehlen Passwort-, Code-,
  PIN-, Token- und Schlüsselfelder darin, und der Rest ist ein HMAC mit einem
  Teilschlüssel des Datenschlüssels. Der erste Start löscht alle Einträge im
  alten Format (Meldung `[idempotenz] … gelöscht`); eine Wiederholung über das
  Update hinweg läuft dann ein zweites Mal statt die alte Antwort zu bekommen.
- **Anleitungen neu laden**: `POST /api/v1/sets/:sn/instructions` ersetzt
  vorhandene geteilte Anleitungen nur noch für Verwalter. Andere Konten holen
  damit nur fehlende (einmal je Set und Tag); sind schon welche da, antwortet
  der Server mit 403 `nur_admins`, und die Weboberfläche zeigt den Knopf
  „Neu laden“ dann nur Verwaltern.
- **PDF-Teileliste**: `POST /api/v1/sets/partslist-pdf` prüft `parts` jetzt
  nach Schema (höchstens 5000 Posten, `quantity` 1–9999, Feldlängen) und
  antwortet sonst mit 400 `eingabe_ungueltig` (Feld in `feld`).
- **Guthaben-Abfrage je Konto begrenzt**: höchstens 20 Abfragen je Konto und
  Stunde, geprüft vor der Grenze für alle (eine je 30 s). Darüber antwortet
  `POST /api/v1/vouchers/:id/guthaben` mit 429, `code: zu_viele_anfragen`,
  `grund: konto` und `wartenSek`; die Weboberfläche bricht den Durchgang über
  alle Karten dann ab wie beim Bot-Schutz.
- **Andere Sitzungen beenden nur mit Passwort**:
  `POST /api/v1/settings/sessions/andere-beenden` verlangt im Rumpf
  `password` (das eigene Passwort). Falsch oder fehlend: 400
  `aktuelles_passwort_falsch`, nach fünf Fehlversuchen 429. Die
  Weboberfläche fragt beim Knopf „Alle anderen abmelden“ danach.
- **Entrypoint**: Die Unterordner von `./data` legt der Container jetzt als
  `brickinv` an, nicht mehr als root. Gehört `./data` einem anderen Nutzer und
  ist `BRICKINV_CHOWN=never` gesetzt (SMB/CIFS), muss die Einhängung dem
  Nutzer `brickinv` des Images gehören; sonst steht im Log eine WARNUNG. Der
  Reparaturschritt (`BRICKINV_CHOWN=auto/always`) ändert nur noch fremde
  Einträge und bleibt im Datenträger.

## 30. Runde 6 – Sicherheit

- **db-rolle gehärtet** (`postgres/app-role.sh`): Die App-Rolle besitzt die
  Datenbank und konnte über `ALTER DATABASE … SET search_path` eigene
  Funktionen in die Superuser-Sitzung von `db-rolle` schieben. Das Skript
  setzt jetzt beim Verbinden `search_path=pg_catalog,pg_temp` und
  `role=none`, ruft nur `pg_catalog.`-Funktionen und setzt zuerst
  `ALTER DATABASE brickinventory RESET ALL` sowie
  `ALTER ROLE brickinventory_app [IN DATABASE …] RESET ALL`. **Folge:**
  Eigene Einstellungen per `ALTER DATABASE … SET` oder an der App-Rolle gehen
  bei jedem `docker compose up` verloren; dauerhafte Einstellungen gehören in
  `command:` des Dienstes `postgres` oder an den Superuser. Sind in der
  Datenbank Event-Trigger aktiv, bricht `db-rolle` mit einer Meldung ab
  (vorher prüfen und deaktivieren: `ALTER EVENT TRIGGER … DISABLE`).
  Für eigene `psql`-Sitzungen als Superuser:
  `docker compose exec -e PGOPTIONS='-c search_path=pg_catalog,pg_temp' postgres psql -U brickinventory`.
- **pgweb mit eigener Leserolle**: Neu in `.env`:
  `PGWEB_DB_PASSWORD=$(openssl rand -hex 24)` (anders als `DB_PASSWORD` und
  `DB_APP_PASSWORD`). **Überholt durch Abschnitt 33:** heute
  `./geheimnisse/pgweb_db_password` (`PGWEB=ja sh scripts/setup-secrets.sh`). `db-rolle` legt `brickinventory_lesen` an: nur `SELECT`,
  ohne die Tabellen `api_tokens`, `qr_login_tokens`, `user_sessions`,
  `webauthn_challenges`, `zweiter_faktor_codes`, `account_link_invites` und
  ohne die Spalten `users.password_hash/verification_token/reset_token`,
  `zweiter_faktor.geheimnis`, `user_settings.value`, `global_settings.value`,
  `vouchers.pin`, `idempotenz.antwort`. pgweb kennt `DB_APP_PASSWORD` nicht
  mehr; ohne `PGWEB_DB_PASSWORD` startet es nicht. Ein `SELECT *` auf
  `users` scheitert dort deshalb – Spalten einzeln nennen. Reparaturen mit
  `psql` als App-Rolle statt über pgweb. Neue Tabellen sieht pgweb nach dem
  nächsten Lauf von `db-rolle` (`docker compose --profile tools up -d pgweb`
  startet ihn mit).
- **restore.sh spielt als App-Rolle ein**: Erst `db-rolle`, dann der Dump als
  `brickinventory_app` in **einer** Transaktion (`psql -1`; ein Fehler lässt
  den alten Stand stehen), dann noch einmal `db-rolle`. Besitzerzeilen
  (`ALTER … OWNER TO …`) und `DROP/COMMENT ON EXTENSION` werden ausserhalb der
  Daten herausgefiltert; auch Dumps von vor der App-Rolle gehen so. Andere
  App-Rolle: `DB_APP_USER=… ./scripts/restore.sh …`.
- **Anmeldung**: Gesperrte und unbestätigte Konten bekommen dieselbe 401
  `anmeldedaten_ungueltig` wie ein falsches Passwort (vorher 403
  `konto_deaktiviert` / `email_nicht_bestaetigt` mit `unverified: true`).
  Neu: `POST /api/v1/auth/bestaetigung-erneut` `{ email }` schickt einen neuen
  Bestätigungslink (höchstens einer je 15 min, Antwort immer gleich). Die
  Anmeldemaske bietet ihn bei 401 an.
- **Zweiter Faktor**: `DELETE /api/v1/auth/users/:id/zweiter-faktor` lehnt
  das eigene Konto mit 400 `eigener_zweiter_faktor` ab; abschalten geht dort
  unter Sicherheit mit Passwort und Code.
- **Haushaltswährung**: Ein Wechsel gilt nur noch für das eigene Konto und
  seine Unterkonten abwärts. Hängt ein Unterkonto zusätzlich an einem fremden
  Hauptkonto mit anderer Währung, antwortet der Wechsel mit 409
  `waehrung_geteiltes_unterkonto`; erst die Verknüpfung lösen.
- **App-Token mit Höchstdauer**: Ein Token aus `POST /api/v1/auth/login` mit
  `never_expires: true` (die App) trägt jetzt neben der Gleitfrist (90 Tage
  ungenutzt) eine feste Grenze von 180 Tagen ab Anmeldung
  (`hard_expires_at`); `token-rotieren` erbt sie, verlängert sie also nicht.
  Danach meldet sich die App neu an. Bestehende Tokens behalten ihre Fristen;
  QR-Zugänge folgen weiter der beim Erzeugen gewählten Laufzeit. Die Antwort
  des Tauschs nennt in `token_info.expires_at` das frühere der beiden Enden.
- **Abhängigkeiten**: `oauth` und `@types/oauth` entfernt (ungenutzt).
  Renovate schlägt npm- und Gradle-Fassungen erst drei Tage nach Erscheinen
  vor. `npm run build` läuft auch ohne den Ordner `Android-App/`.

## 31. Runde 7 – Sicherheit

> **Überholt durch Abschnitt 76:** Im angemeldeten Bereich fragt der Server
> weder Passwort noch Code ein zweites Mal; `x-bestaetigung` gibt es nicht mehr.

Was der Betrieb tun muss, steht zuerst; danach, was sich für Clients ändert.

**Vor dem Update**

- **Datenschlüssel noch in `data/.datenschluessel`?** Dann jetzt nach
  `schluessel/datenschluessel` umziehen (Abschnitt 21): app und jobs hängen
  `./schluessel` ab dieser Fassung **nur lesend** ein und können ihn nicht
  mehr selbst anlegen. Wer schon umgezogen ist, muss nichts tun.

**Beim Update** (`docker compose up -d --build`)

- Neuer Einmal-Dienst **`schluessel`** (läuft vor app und jobs, ohne Netz):
  Er legt `./schluessel/datenschluessel` an, falls er fehlt, und setzt
  Eigentümer `brickinv`, Modus 400, Ordner 700. Im Protokoll:
  `[schluessel] Datenschlüssel vorhanden.` Bei einer Neuinstallation steht dort
  „Neuer Datenschlüssel angelegt“ — diese Datei getrennt von `data/` sichern.
- **Ressourcengrenzen** je Dienst (`mem_limit`, `pids_limit`, `cpus`):
  app und jobs 1 GB, postgres 1 GB/300 Prozesse, caddy 256 MB. Auf einem Gerät
  mit wenig Speicher oder bei sehr grossen Sammlungen in `.env` anpassen:
  `APP_MEM_LIMIT`, `JOBS_MEM_LIMIT`, `DB_MEM_LIMIT`, `CADDY_MEM_LIMIT`
  (z. B. `768m`, `2g`) und `APP_CPUS`, `JOBS_CPUS`, `DB_CPUS`, `CADDY_CPUS`.
  Stösst ein Dienst an die Grenze, zeigt `docker inspect <container>`
  `"OOMKilled": true`; dann den Wert erhöhen.

**Optional**

- **Geheimnisse als Dateien** (Docker-Secrets): `SESSION_SECRET_FILE`,
  `PGPASSWORD_FILE`, `DATABASE_URL_FILE`, `ADMIN_PASSWORD_FILE` statt der
  Variablen (nie beide). **Überholt durch Abschnitt 33:** `compose.yaml` hängt
  die Secrets selbst ein; ein Override wie unten ist nicht mehr nötig und
  gehört entfernt. Beispiel als `compose.override.yaml` neben
  `compose.yaml`:

  ```yaml
  services:
    app:
      environment:
        SESSION_SECRET: ""
        SESSION_SECRET_FILE: /run/secrets/session_secret
        PGPASSWORD: ""
        PGPASSWORD_FILE: /run/secrets/db_app_password
      secrets: [session_secret, db_app_password]
    jobs:
      environment:
        PGPASSWORD: ""
        PGPASSWORD_FILE: /run/secrets/db_app_password
      secrets: [db_app_password]
  secrets:
    session_secret:  { file: ./geheim/session_secret }
    db_app_password: { file: ./geheim/db_app_password }
  ```

  `compose.yaml` verlangt `SESSION_SECRET` und `DB_APP_PASSWORD` weiterhin in
  `.env` (die Prüfung `:?` greift vor dem Override). `DB_APP_PASSWORD` braucht
  der Dienst `db-rolle` als echten Wert; für `SESSION_SECRET` genügt dort ein
  Platzhalter. Postgres und `db-rolle` bekommen ihre Passwörter weiter als
  Umgebungsvariable (`db-rolle` läuft nur kurz).
- **Verschlüsselte Sicherungen** mit [age](https://age-encryption.org):
  Auf einem **anderen** Rechner `age-keygen -o backup-schluessel.txt`; den
  privaten Schlüssel dort und offline aufbewahren. Auf dem Server
  `apt install age` und beim Aufruf
  `BACKUP_AGE_EMPFAENGER=age1… ./scripts/backup.sh` (oder
  `BACKUP_AGE_EMPFAENGER_DATEI=<Datei mit einem Empfänger je Zeile>`). Es
  entstehen nur `db_….sql.gz.age` und `data_….tar.gz.age`, kein Klartext.
  Zurück: `BACKUP_AGE_IDENTITAET=backup-schluessel.txt ./scripts/restore.sh
  backups/db_….sql.gz.age backups/data_….tar.gz.age`. Den Datenschlüssel
  (`BACKUP_SCHLUESSEL_ZIEL`) weiterhin getrennt aufbewahren.

**Was sich für Clients ändert**

- **Ein Bestätigungsweg mit zweitem Faktor**: Bei aktivem TOTP verlangen
  jetzt alle Routen mit Passwortbestätigung zusätzlich `code` (TOTP- oder
  Wiederherstellungscode) **oder** `passkey` (Antwort auf
  `POST /auth/passkey/anmelden/optionen` mit `zweck: "zweiter_faktor"`), auch
  mit dem Verwalterpasswort: `token-create`, `qr-token`, alle Verwalterrouten
  unter `/auth/users`, `DELETE /bestand`, `/settings/sessions/andere-beenden`,
  SMTP-Änderung über `POST /settings` (`admin_password` + `code`),
  `zweiter-faktor/einrichten` und die bisherigen (Passwortwechsel, E-Mail,
  Passkey anlegen/löschen, 2FA abschalten, Haushalt beitreten mit
  `faktor_code`). Fehlt beides: 400 `zweiter_faktor_noetig` (mit
  `passkey: true`, wenn das Konto Passkeys hat). Die Webapp fragt den Code
  selbst nach. `zweiter-faktor/einrichten` antwortet bei schon aktivem
  Faktor ohne Code mit `zweiter_faktor_noetig` statt 409. Welche Routen das
  sind, steht im Vertrag als `x-bestaetigung` (`docs/openapi.json`).
- **Bremsen je Zugang**: Falsche Passwörter und falsche Codes zählen je
  Konto **und** Sitzung bzw. App-Token (über den Tausch hinweg); Codes in
  einem eigenen Zähler, 5 je Stunde, den nur ein richtiger Code löscht.
  Fehlversuche aus einer fremden Sitzung sperren die eigene nicht mehr.
- **Hinweis-Mails** (wo Mail eingerichtet ist): neuer App-Token, neuer
  QR-Zugang (an den Inhaber), neuer oder ernannter Verwalter und ein vom
  Verwalter entfernter zweiter Faktor (an alle Verwalter, der Faktor auch an
  das betroffene Konto).
- `GET /api/v1/startup-status` nennt Schritt und Unterstand nur noch
  angemeldet; anonym bleiben `ready`, `progress`, `total`.

**Aufgaben in den GitHub-Einstellungen (nur dort möglich)**

1. *Settings → Environments → New environment* `docker-hub`:
   *Required reviewers* (sich selbst), *Deployment branches and tags* →
   *Selected branches* `main`. Die Docker-Hub-Secrets `DOCKERHUB_USERNAME`
   und `DOCKERHUB_TOKEN` dort als *Environment secrets* anlegen und die
   gleichnamigen *Repository secrets* löschen. Danach wartet jeder
   Veröffentlichungslauf auf die Freigabe (einmal für beide Architekturen,
   einmal für Manifest und Signatur). Ohne diese Einrichtung legt GitHub die
   Umgebung beim ersten Lauf ohne Schutz an; der Lauf geht dann wie bisher.
2. *Settings → Branches*: Schutzregel für `main` mit den Pflicht-Checks
   *CI* und *Sicherheit*, kein Force-Push.
3. Der Trivy-Lauf für Caddy, PostgreSQL und pgweb ist jetzt scharf: Meldet
   er behebbare Lücken, den Dependabot-PR mit dem neuen Digest übernehmen
   oder die Lücke mit Grund und Ablaufdatum in `.github/trivy-operation.yaml`
   eintragen.

## 32. Runde 8 – Sicherheit

Was der Betrieb tun muss, steht zuerst; danach, was sich für Clients ändert.

**In den GitHub-Einstellungen**

- **Renovate statt Dependabot für Images und Actions**: `renovate.json` pflegt
  jetzt auch die Digests in `Dockerfile` und `compose.yaml` und die
  Commit-SHAs der Actions; `.github/dependabot.yml` ist entfernt, sonst kämen
  dieselben PRs doppelt. Prüfen, dass die Renovate-App für das Repository
  eingeschaltet ist (*Settings → GitHub Apps*). Die Sicherheitswarnungen von
  Dependabot (*Settings → Code security*) bleiben davon unberührt. Ein Sprung
  auf eine neue PostgreSQL-Hauptversion kommt erst nach Freigabe im
  Dependency-Dashboard: Er braucht einen Umzug der Daten (`POSTGRES-18.md`).

<a id="ca-einrichten"></a>

**Eigene, auf BRICK_HOST beschränkte CA (empfohlen, nicht automatisch)**

Caddys eigene Wurzel gilt auf jedem Gerät, das sie installiert hat, für jede
Adresse: Wer ihren Schlüssel aus `./caddy/data/caddy/pki/authorities/local/`
oder aus einer Sicherung von `./caddy/` bekommt, stellt Zertifikate für Bank
und Mail aus, denen diese Geräte trauen. `scripts/setup-ca.sh` legt
stattdessen eine Wurzel an, die nur für `BRICK_HOST` gilt (Name Constraints),
und eine Zwischenstelle für Caddy; der Schlüssel der Wurzel bleibt nicht auf
dem Server. Ohne diese Schritte läuft alles wie bisher.

1. Im Ordner mit `compose.yaml`:
   ```
   sudo sh scripts/setup-ca.sh
   ```
   Mit sudo, weil Caddy im Container als root ohne Capabilities nur Dateien
   liest, die root gehören. Es liest `BRICK_HOST` aus `.env` (oder
   `sudo sh scripts/setup-ca.sh nas.example.lan`)
   und schreibt `./caddy/ca/root.crt`, `zwischen.crt`, `zwischen-kette.crt`
   und `zwischen.key`. Den Schlüssel der Wurzel verwirft es; wer ihn behalten
   will: `sudo WURZEL_SCHLUESSEL=/media/usb/brickinventory-wurzel.key sh scripts/setup-ca.sh`
   — die Datei danach vom Server wegbringen. Die Ausgabe nennt den neuen
   Fingerabdruck. Braucht `openssl` auf dem Server.
2. Caddy mit der neuen CA starten und die alte CA samt ihren Zertifikaten
   entfernen, sonst liefert Caddy bis zur nächsten Erneuerung noch das alte
   Blatt aus (vorher eine Kopie offline ablegen, wer zurück will):
   ```
   docker compose stop caddy
   sudo rm -rf caddy/data/caddy/pki/authorities/local caddy/data/caddy/certificates/local
   docker compose up -d caddy
   ```
   `compose.yaml` hängt `./caddy/ca` nur lesend ein; das Startskript nimmt
   die eigene CA, sobald `zwischen.key` dort liegt, und gibt der App deren
   Wurzel (`/ca.crt`, QR-Code). Prüfen: Einstellungen → Sicherheit zeigt den
   Fingerabdruck aus Schritt 1.
3. Auf jedem Gerät die alte Wurzel „BrickInventory“ entfernen und die neue
   von `http://<BRICK_HOST>/ca.crt` installieren (Abschnitt 14, Fingerabdruck
   vergleichen).
4. Die Android-App einmal neu verknüpfen (QR-Code): Sie meldet sonst ein
   geändertes Zertifikat und verlangt den neuen Fingerabdruck.
5. Sicherungen von `./caddy/` aus der Zeit davor enthalten den Schlüssel der
   alten, unbeschränkten Wurzel: löschen oder wie ein Passwort verwahren.
   Ist die alte Wurzel von allen Geräten entfernt, ist er wertlos.

Die Zwischenstelle gilt 3649 Tage. Danach (oder bei Verdacht auf einen
abgeflossenen `zwischen.key`) mit `sudo NEU=1 sh scripts/setup-ca.sh` eine
neue CA anlegen und die Schritte 2–4 wiederholen. Zurück zu Caddys CA:
`./caddy/ca` umbenennen und Caddy neu starten; er legt dann eine neue,
unbeschränkte Wurzel an (Schritte 3–4).

**Beim Update** (`docker compose up -d --build`)

- **pgweb** startet mit `--lock-session`: Die Oberfläche bietet keinen
  Verbindungsdialog mehr und spricht nur mit `PGWEB_DATABASE_URL`, nicht mit
  anderen Hosts oder Ports im Docker-Netz.
- **db-rolle** entzieht `PUBLIC` das Recht `TEMPORARY` an der Datenbank: Die
  Leserolle legt keine temporären Tabellen mehr an. Die App behält es als
  Eigentümerin der Datenbank. Nichts zu tun; der Dienst läuft bei jedem `up`.

**Was sich für Clients ändert**

- **Token oder Sitzung, nie beides**: `POST /auth/login` ohne `ohne_token`
  und `POST /auth/passkey/anmelden` mit `mit_token` geben nur noch den Token
  aus, kein `Set-Cookie` und keine Sitzung. Bisher hielt jeder solche Client
  neben dem Token (Scope `app`) eine Sitzung mit den vollen Rechten des
  Kontos. Die Web-App (`ohne_token: true`) und die Android-App (keine
  Cookies) sind nicht betroffen; ein eigenes Skript, das sich auf den Keks
  aus einer Token-Anmeldung verlassen hat, meldet sich mit `ohne_token: true`
  an. Kann der Token nicht gespeichert werden, antwortet die Anmeldung jetzt
  immer mit 500 `token_nicht_ausgestellt`.
- **Endgültig löschen nur mit Bestätigung**: `DELETE /papierkorb`,
  `DELETE /papierkorb/:id` und `DELETE /vouchers/:id` verlangen wie
  `DELETE /bestand` das Passwort (`password`) und bei aktivem zweitem Faktor
  `code` oder `passkey` im Rumpf; ohne antworten sie 400
  `aktuelles_passwort_falsch` bzw. `zweiter_faktor_noetig`. Die Web-App fragt
  beides ab. Die Android-App muss beim Löschen eines Gutscheins nachziehen
  (Passwortdialog, Rumpf am `DELETE`); bis dahin scheitert das Löschen dort
  mit der Meldung des Servers.
- **Kopierte App-Tokens fallen auf** (Migration 0092): Ein durch
  `POST /auth/token-rotieren` ersetzter Token bleibt als Hash in
  `api_tokens_verbraucht` stehen, solange sein Gerät angemeldet ist. Kommt er
  mehr als 60 Sekunden nach der ersten Nutzung des Nachfolgers wieder (als
  Anfrage oder zum Tausch), endet die ganze Kette dieses Geräts samt
  Nachfolger, und der Inhaber bekommt die Mail „ein schon ersetzter
  App-Zugang wurde erneut benutzt“. Andere Geräte bleiben angemeldet. Für
  Clients heisst das: den neuen Token speichern, bevor er benutzt wird, und
  den alten danach nicht mehr schicken — die Android-App tut das schon.
- **Gutscheine nur maskiert**: Jede Antwort mit einem Gutschein
  (`GET /vouchers`, `POST`/`PUT /vouchers`, `POST /vouchers/pdf`,
  `POST /vouchers/:id/guthaben`) trägt als `number` nur `…` und die letzten
  vier Ziffern und als `pin` `•••` (oder `null` ohne PIN). Den Klartext gibt
  `POST /vouchers/:id/klartext` mit `password` (bei aktivem zweitem Faktor
  dazu `code` oder `passkey`): `{ success, id, number, pin }`. Jeder Abruf
  steht im Verwaltungsprotokoll („Gutscheinnummer und PIN angezeigt“, mit
  den letzten vier Ziffern). `PUT /vouchers/:id` nimmt die Maske als
  „unverändert“: Ein Formular, das sie zurückschickt, ändert Nummer und PIN
  nicht. Die Web-App fragt beim Einblenden der PIN, beim Kopieren und vor
  dem Löschen das Passwort ab; „Rückgängig“ nach dem Löschen gibt es nur,
  wenn der Klartext vorher abgerufen wurde. Die Android-App zeigt bis zu
  ihrem Nachzug nur die Maske (Kopieren liefert „…1234“).
- **Gutschein-PDFs nur mit Einmal-Ticket**: `GET /vouchers/:id/pdf` und
  `GET /vouchers/export/pdf` verlangen `?ticket=…`, sonst 403
  `pdf_freigabe_noetig`. Das Ticket gibt `POST /vouchers/:id/pdf-freigabe`
  bzw. `POST /vouchers/export/pdf-freigabe` mit `password` (bei aktivem
  zweitem Faktor dazu `code` oder `passkey`): `{ success: true, ticket,
  gueltig_sek: 60 }`. Es gilt für genau einen Abruf, 60 Sekunden, nur für
  dieses Konto und dieses PDF (bzw. den Export); jede Freigabe steht im
  Verwaltungsprotokoll. Der Dateiname ist jetzt `gutschein-<id>.pdf`, ohne
  Kartennummer. Die Web-App lädt das PDF einmal und zeigt es aus dem
  Speicher. Die Android-App muss nachziehen: Bis dahin öffnet sie keine
  Gutschein-PDFs (403).

## 33. Runde 9 – Sichere Vorgaben im Betrieb

Bisher waren die sicheren Wege angeboten, ab dieser Fassung sind sie
**Pflicht**. Ein `docker compose up -d --build` ohne die Schritte unten
scheitert mit einer Meldung, die auf diesen Abschnitt zeigt. Reihenfolge
einhalten; alles im Ordner mit `compose.yaml`.

**1. Geheimnisse als Dateien (Pflicht)**

<a id="geheimnisse"></a>

`SESSION_SECRET`, `DB_PASSWORD`, `DB_APP_PASSWORD` und die pgweb-Passwörter
stehen nicht mehr in der Umgebung der Container (die zeigt `docker inspect`
jedem mit Zugang zu Docker), sondern als Docker-Secrets unter
`/run/secrets/`. Die Dateien liegen in `./geheimnisse/`:

```
sh scripts/setup-secrets.sh
```

Das Skript übernimmt die Werte aus der bisherigen `.env` und erzeugt fehlende
zufällig. Vorhandene Dateien überschreibt es nie. Liegt `./pgdata18` schon da
und fehlt `DB_PASSWORD` in `.env`, bricht es ab: Das Superuser-Passwort steht
in der Datenbank, ein neues passte nicht. Danach:

- Die Zeilen `SESSION_SECRET`, `DB_PASSWORD`, `DB_APP_PASSWORD`,
  `PGWEB_PASSWORD` und `PGWEB_DB_PASSWORD` aus `.env` löschen. Das Skript
  nennt sie am Ende.
- `./geheimnisse/` wie `schluessel/` behandeln. Der Ordner ist nur für seinen
  Besitzer offen (700), die Dateien darin sind lesbar (444), damit die
  Dienste sie ohne root lesen. Nicht ins Repository, nicht neben die
  Sicherungen.
- Wer `compose.override.yaml` aus Abschnitt 31 („Geheimnisse als Dateien“)
  angelegt hat, löscht dort die `secrets`- und `*_FILE`-Einträge.
  `compose.yaml` macht das jetzt selbst.

**2. Zertifikat: eigene CA, Let's Encrypt oder ausdrücklich Caddys CA (Pflicht)**

Caddy fällt nicht mehr still auf seine eigene CA zurück. Diese CA hat keine
Namensbeschränkung: Ein Gerät mit ihrer Wurzel traut ihr für jede Adresse.
Ohne eine der drei Angaben startet Caddy nicht. `docker compose logs caddy`
zeigt dann „keine eigene, auf BRICK_HOST beschränkte CA“.

- **Empfohlen, im Heimnetz:** `sudo sh scripts/setup-ca.sh`, danach
  weiter wie in Abschnitt 32 (alte CA entfernen, neue Wurzel auf die Geräte,
  App neu verknüpfen). Wer das schon gemacht hat, muss nichts tun.
- **Öffentlicher Name** (aus dem Internet auf Port 80 und 443 erreichbar): in
  `.env` `BRICK_TLS=acme` und optional `ACME_EMAIL=…`. Das Zertifikat kommt
  dann von Let's Encrypt, auf die Geräte muss keine Wurzel, und `/ca.crt`
  antwortet 404. Die Android-App einmal neu verknüpfen.
- **Übergang, bewusst:** `CA_OHNE_NAMENSBESCHRAENKUNG=ja` in `.env` startet
  wie bisher mit Caddys CA und schreibt bei jedem Start eine Warnung ins
  Protokoll.

**Fingerabdruck vergleichen (Pflichtschritt beim Installieren der Wurzel).**
`http://<BRICK_HOST>/ca.crt` ist unverschlüsselt. Wer im Netz mitliest, kann
die Datei austauschen. Vor dem Installieren den SHA-256-Fingerabdruck, den
das Gerät anzeigt, mit dem auf dem Server vergleichen:

```
docker compose logs caddy | grep Fingerabdruck
```

`scripts/setup-ca.sh` nennt denselben Wert bei der Einrichtung. Weicht er
ab, nicht installieren.

**3. Sicherungen nur verschlüsselt (Pflicht)**

<a id="backup-empfaenger"></a>

`scripts/backup.sh` sichert ohne Empfänger nichts mehr. Ein Cron-Lauf meldet
dann `FEHLER: kein Empfänger`. Einmalig einrichten:

1. Auf einem **anderen** Rechner: `age-keygen -o backup-schluessel.txt`.
   Diese Datei offline aufbewahren (Passwort-Safe, USB-Stick). Sie ist der
   einzige Weg zurück an die Daten.
2. Den öffentlichen Schlüssel (`age1…`, steht in der Ausgabe) auf dem Server
   in `./backup-empfaenger.txt` eintragen, einen je Zeile. Für einen zweiten
   Verwahrer eine zweite Zeile anlegen.
3. `apt install age` auf dem Server, dann einmal `./scripts/backup.sh`. Es
   entstehen nur noch `db_….sql.gz.age` und `data_….tar.gz.age`.
4. Zurückspielen probehalber: `BACKUP_AGE_IDENTITAET=backup-schluessel.txt
   ./scripts/restore.sh backups/db_….sql.gz.age backups/data_….tar.gz.age`.

Unverschlüsselte Sicherungen gibt es nur noch mit ausdrücklichem
`BACKUP_KLARTEXT=ja`. Alte `*.sql.gz` lassen sich weiter einspielen. Den
Datenschlüssel (`BACKUP_SCHLUESSEL_ZIEL`) weiter getrennt aufbewahren.

**4. pgweb (nur wer es benutzt)**

- Die Passwörter kommen jetzt aus `./geheimnisse/`:
  `PGWEB=ja sh scripts/setup-secrets.sh`, danach
  `docker compose up -d db-rolle`. Das Passwort für die Anmeldung im Browser
  steht in `geheimnisse/pgweb_password` (bisheriges `PGWEB_PASSWORD` wird
  übernommen). Ohne diesen Schritt hat die Leserolle kein Passwort und pgweb
  startet nicht.
- pgweb läuft als uid 1000, schreibgeschützt, ohne Capabilities und in einem
  eigenen Netz `pgweb-net` nur mit `postgres`. App, Jobs und Caddy erreichen
  es nicht mehr.
- Die Leserolle liest nur noch eine **Allowlist** je Tabelle
  (`LESEN_SPALTEN` in `postgres/app-role.sh`). Eine neue Tabelle oder
  Spalte ist für pgweb unsichtbar, bis sie dort eingetragen ist. Nicht mehr
  lesbar sind zusätzlich `auftraege.nutzlast`, `vouchers.number` und
  `nummer_suche`, `passkeys.credential_id` und `public_key`,
  `zweiter_faktor.letzter_schritt` und die ganze Tabelle `idempotenz`.

**5. Anmeldebremse an Caddy (nichts zu tun)**

Die Anmeldewege (`/api/v1/auth/login`, `register`, `forgot-password`,
`reset-password`, `bestaetigung-erneut`, `qr-login`, `token-rotieren`,
`passkey/anmelden`) gehen höchstens zu viert gleichzeitig an die App, mit
Rümpfen bis 16 KB. Der Rest wartet bei Caddy. Eine Flut aus vielen Adressen
verlangsamt so die Anmeldung, belegt aber nicht alle Kerne mit bcrypt.
Echte Raten je Adresse kann das Standard-Image von Caddy nicht zählen (dafür
bräuchte es ein eigenes Caddy-Image mit Zusatzmodul). Die Grenzen je
Adresse und Konto setzt weiterhin der Server.

**6. Lieferkette (nichts zu tun; zum Prüfen)**

- Das Image installiert Abhängigkeiten mit `npm ci --ignore-scripts`; nur
  esbuild baut sein Install-Skript gezielt (`npm rebuild esbuild`). Die CI
  macht es genauso und ist ab einer Lücke der Stufe `moderate` rot.
- Jedes veröffentlichte Image trägt eine Herkunftsbescheinigung und eine
  Stückliste. Prüfen: siehe README im Wurzelverzeichnis
  (`cosign verify …`, `gh attestation verify …`). In den
  GitHub-Einstellungen ist nichts zu tun: Der Workflow braucht nur
  `attestations: write`, das er selbst anfordert.

## 34. Runde 10 – Mandantentrennung, Routing und Verwalter

Für Betreiber in Docker ist nichts umzustellen, ausser beim zweiten Faktor
der Verwalter (Punkt 1). Wer ausserhalb von Docker betreibt, beachtet Punkt 4.

**1. Verwalter brauchen einen zweiten Faktor**

Ein Konto mit Verwalterrechten ohne Code-Generator (TOTP) kommt nach der
Anmeldung nur noch bis zu dessen Einrichtung. Ein Passkey allein genügt
nicht: Die Anmeldung mit Passwort verlangt den zweiten Faktor nur bei
eingerichtetem Code-Generator. Die Webapp
zeigt dafür eine eigene Seite; alle anderen Anfragen antworten mit 403
`zweiter_faktor_pflicht`. Empfehlung: Vor dem Update in der Webapp unter
Einstellungen → Zweiter Faktor einrichten, solange niemand sonst das
Passwort kennen kann. App-Zugänge mit Scope `app` tragen keine
Verwalterrechte und sind nicht betroffen. Hat ein Verwalter Telefon und
Codes verloren, setzt ein anderer Verwalter den Faktor zurück (wie bisher);
danach verlangt die Anmeldung die neue Einrichtung.

**2. BrickLink-Nummern je Konto**

Korrekturen beim Wanted-Import und die BrickLink-Nr. einer eigenen Figur
gelten nur noch für das eigene Konto (Tabelle `bl_zuordnung_eigen`,
Migration 0094). Die gemeinsame Zuordnung schreiben nur noch Rebrickable und
BrickLink, und ein dort vorhandener Wert wird nicht mehr ersetzt. Was vor
dem Update ein Konto in die gemeinsame Zuordnung geschrieben hat, lässt sich
von geprüften Werten nicht unterscheiden. Wer fremde Konten auf dem Server
hat und an Figurenpreisen oder -bildern zweifelt, leert die Figurenzeilen;
abweichende Nummern trägt danach jedes Konto selbst wieder ein:

```
docker compose exec postgres psql -U brickinventory -c "DELETE FROM bl_zuordnung WHERE art IN ('fig','set')"
```

**3. Weitere Härtungen**

- Pfade unterscheiden Gross- und Kleinschreibung: `/api/v1/Sets` ist 404.
- Ohne Anmeldung liest der Server höchstens 16 KB Rumpf (Anmelden,
  Registrieren, Zurücksetzen); alles andere erst nach der Anmeldung.
- Gutschein-PDFs: höchstens 200 Seiten (sonst 422 mit Hinweis), gelesen in
  einem eigenen Thread, je Konto eines zugleich. Uploads allgemein höchstens
  zwei, Ereignisströme sechs je Konto zugleich (sonst 429).
- Passwörter: mindestens **12** Zeichen. Bestehende Passwörter gelten weiter;
  die Regel greift beim nächsten Wechsel.
- Eine Anmeldung der App mit Passwort schickt wie `token-create` eine
  Hinweis-Mail „neuer App-Zugang“.
- Registrierungen, deren Adresse nach 7 Tagen nicht bestätigt ist, löscht der
  tägliche Aufräumlauf (Migration 0095). Konten, die nur eine neue Adresse
  noch nicht bestätigt haben, bleiben.
- Jedes Konto kann sich unter Einstellungen → Gefahrenzone selbst löschen
  (Passwort und, falls eingerichtet, zweiter Faktor). Das letzte aktive
  Verwalterkonto kann es nicht.

**4. Betrieb ohne Docker: NODE_ENV und Superuser**

- `npm start` setzt jetzt `NODE_ENV=production`. Ohne `NODE_ENV` gelten die
  Regeln des Betriebs: Ohne eigenes `SESSION_SECRET` (mindestens 32 Zeichen)
  startet der Server nicht. Das Entwicklungsgeheimnis gibt es nur bei
  ausdrücklichem `NODE_ENV=development` oder `test` (`npm run dev` setzt es).
<a id="superuser-ausnahme"></a>

- In Produktion verweigert der Server den Start als Datenbank-Superuser
  (`COPY … PROGRAM` hiesse bei einer Lücke Codeausführung auf dem
  Datenbankhost). Richtig ist eine eigene Rolle (Abschnitt 29; in Docker
  richtet `db-rolle` sie ein). Wer bewusst als Superuser betreibt, setzt
  `DB_SUPERUSER_ERLAUBT=1`; der Start warnt dann bei jedem Lauf.

## 35. Runde 11 – Langsame Anfragen, Host-Kopf und E-Mail-Bestätigung

Für Betreiber in Docker hinter Caddy ist nichts umzustellen; das neue
`Caddyfile` kommt mit dem Update. Wer ohne Caddy (Klartext, Port 3000) oder
mit eigenem Reverse-Proxy betreibt, beachtet Punkt 2.

**1. Langsame Clients blockieren die Anmeldung nicht mehr**

- Caddy liest den Rumpf der Anmeldewege ganz, bevor er eine der vier
  Verbindungen zur App belegt (`request_buffers 32KB`); vorher konnten vier
  absichtlich langsame Rümpfe die Anmeldung für alle anhalten. Köpfe müssen
  in 10 s ankommen (`timeouts { read_header 10s }`, Vorgabe von Caddy: eine
  Minute). Eine harte Frist für Rümpfe setzt das Caddyfile bewusst nicht: Sie
  bräche lange Uploads (Anleitungen bis 50 MB) ab.
- Die App selbst: Kopf 15 s, ganze Anfrage fünf Minuten (wie bisher die
  Vorgabe von Node, jetzt ausdrücklich). Ohne Anmeldung muss der Rumpf
  (höchstens 16 KB) in 10 s da sein, sonst `408 anfrage_zu_langsam`. Wer
  einen eigenen Reverse-Proxy vor die App stellt, sollte dort die
  Anmeldewege ebenso puffern.

**2. Mit `APP_BASE_URL` nur noch unter diesem Namen**

Ist `APP_BASE_URL` gesetzt, antwortet die App auf einen anderen `Host`-Kopf
mit `421 fremder_host` („Dieser Server antwortet nur unter …"). Das schützt
im Klartextbetrieb gegen DNS-Rebinding. Frei bleiben `localhost`/`127.0.0.1`,
Anfragen mit App-Token (`Authorization: Bearer`), `/ca.crt` und
`/api/v1/health…`. Hinter Caddy ändert sich nichts, weil Caddy ohnehin nur
`BRICK_HOST` bedient. Wer im Klartextbetrieb den Server im Browser unter
einer IP-Adresse aufruft, `APP_BASE_URL` aber auf einen Namen gesetzt hat,
nimmt künftig diesen Namen (oder setzt `APP_BASE_URL` auf die Adresse, die
alle Geräte benutzen). Die Android-App mit eingerichtetem Zugang ist nicht
betroffen; eine neue Anmeldung der App braucht dieselbe Adresse wie
`APP_BASE_URL` (der QR-Code trägt sie ohnehin).

**3. E-Mail-Bestätigung per Knopf**

Der Link in der Bestätigungsmail (`/verify?token=…`) bestätigt nicht mehr
beim Öffnen. Er öffnet eine Seite mit dem Knopf „Adresse bestätigen"; erst
der Knopf bestätigt (`POST /api/v1/auth/email-bestaetigen` `{ token }`,
ohne Anmeldung, 400 `bestaetigungslink_ungueltig` bei falschem oder
abgelaufenem Link). So bestätigt kein Link-Scanner eines Mailanbieters eine
fremde Adresse. Links aus älteren Mails gelten weiter, brauchen aber den
Klick. Die Android-App ruft `/verify` nicht auf; der Link öffnet auch auf dem
Telefon die Webseite.

**4. Weitere Härtungen**

- Fehler mit Status 4xx ohne eigenen Code nennen nicht mehr den Text einer
  Bibliothek (z. B. „Failed to decode param", „incorrect header check",
  Dateipfade), sondern `anfrage_ungueltig`, `nicht_gefunden` oder
  `anfrage_zu_gross` mit Satz in der Sprache des Anfragenden. Der Rohtext
  steht im Protokoll.
- Kaufpreis umhängen (`PUT …/acquisitions/:id` mit `owner_user_id`): Eine
  Erfassung eines fremden Kontos antwortet wie eine fehlende mit 404
  `kaufpreis_nicht_gefunden` statt 403 `kein_schreibrecht`.
- Bild-Proxy: Der `Content-Type` geht nur noch aus einer festen Liste hinaus
  (JPEG, PNG, GIF, WebP, AVIF), sonst `image/jpeg`; der rohe Wert des CDN
  nie mehr. Vorhandene Cache-Einträge werden beim Ausliefern ebenso normiert.

## 36. Runde 11 – Erststart des Verwalters ohne dritte Passwortabfrage

- `POST /api/v1/auth/zweiter-faktor/einrichten` geht bis fünf Minuten nach
  einer Anmeldung mit Passwort (oder einem Passwortwechsel) in **derselben
  Sitzung** einmal ohne `password`. Mit App-Token gibt es diese Frist nie; die
  Android-App schickt das Passwort wie bisher mit.
- Ohne Passwort und ohne Frist antwortet die Route jetzt mit 400
  `aktuelles_passwort_erforderlich` (vorher `aktuelles_passwort_falsch`); die
  Bremse für Fehlversuche zählt das nicht mehr mit.
- Eingerichtet ist der zweite Faktor weiterhin erst mit dem Code aus der App.
  Sitzungen von vor dem Update haben keine Frist; nach dem Update genügt eine
  neue Anmeldung.

## 37. Runde 12 – Mailadressen, zweiter Faktor, Protokoll und Sicherung

**1. Nur noch reine E-Mail-Adressen**

- Registrierung, Profil, „Passwort vergessen“, „Bestätigung erneut senden“
  und der SMTP-Test nehmen nur noch eine einzelne Adresse an: kein
  Anzeigename (`Name <a@b.de>`), keine Liste (`a@b.de,c@d.de`), keine der
  Zeichen `< > " , ; : ( ) [ ] \`, keine Leer- oder Steuerzeichen. Sonst 400
  `email_ungueltig`.
- Der Versand prüft jede Adresse ein zweites Mal und gibt sie nodemailer als
  Umschlag (`envelope`) vor; an eine unreine gespeicherte Adresse geht keine
  Mail mehr.
- **Bestand:** Beim Start meldet der Server Konten, deren gespeicherte Adresse
  die Regel verletzt (`[konto] … Konto/Konten mit einer E-Mail-Adresse, die
  keine einzelne reine Adresse ist (IDs …)`). Geändert wird nichts. Diese
  Konten melden sich weiter mit dem Benutzernamen an, bekommen aber keine
  Mails; im Konto eine gültige Adresse eintragen oder, wenn es ein
  Spam-Konto ist, unter Verwaltung löschen. Prüfen von Hand:
  `SELECT id, username FROM users WHERE email ~ '[<>",;:() ]';`

**2. Zweiter Faktor: Passwort nur beim Pflicht-Erststart entbehrlich**

- `POST /api/v1/auth/zweiter-faktor/einrichten` ohne `password` geht nur noch
  für einen **Verwalter ohne Faktor** in den fünf Minuten nach seiner
  Anmeldung (Abschnitt 36). Jedes andere Konto bekommt 400
  `aktuelles_passwort_erforderlich`; Webapp und Android-App fragen dann nach
  dem Passwort (die App schickt es ohnehin immer mit).
- Neue Mails an den Inhaber, wenn SMTP eingerichtet ist: „zweiter Faktor
  eingerichtet“ und „zweiter Faktor abgeschaltet“. Scheitert der Versand,
  bleibt die Änderung bestehen; der Fehler steht im Protokoll.

**3. Anmeldeereignisse im Protokoll**

- Je fehlgeschlagener Anmeldung, Sperre, falschem Code und falscher
  Bestätigung eine Warnzeile `[anmeldung] <ereignis>` mit JSON-Kontext
  `{"ereignis", "adresse", "konto"}` (bei Bestätigungen `art`, `zugang`),
  auf stderr (Docker-Log) und in `app_logs` (Verwaltung → Protokoll).
  Ereignisse: `anmeldung_fehlgeschlagen`, `anmeldung_gesperrt`,
  `zweiter_faktor_falsch`, `bestaetigung_fehlgeschlagen`,
  `bestaetigung_gesperrt`. Nie Passwort oder Code; ein unbekannter Name
  erscheint nur als `"konto":"unbekannt"`. `adresse` ist die IPv4-Adresse
  bzw. das IPv6-/64.
- fail2ban-Beispiel (Docker-Log als Quelle):
  `failregex = "nachricht":"\[anmeldung\] anmeldung_fehlgeschlagen".*"adresse":"<HOST>"`
  Hinter Caddy steht dort die echte Adresse nur mit `TRUST_PROXY`.
- Erreicht ein Konto die Kontosperre (fünf Fehlversuche in 15 Minuten),
  bekommt der Inhaber eine Mail „mehrere fehlgeschlagene Anmeldeversuche“,
  höchstens einmal am Tag.

**4. Einstellungen: Registrierung und API-Schlüssel nur mit Passwort**

- `POST /api/v1/settings` verlangt für `registration_enabled`,
  `rebrickable_api_key`, `brickset_api_key` und die vier BrickLink-Schlüssel
  (wie bisher für `smtp_*`) `admin_password` und bei aktivem Faktor den Code —
  nur wenn sich der Wert wirklich ändert. Ohne Passwort 400
  `aktuelles_passwort_erforderlich`. Alle Verwalter bekommen eine Mail.
- Der Konfigurations-Import übernimmt diese Schlüssel nicht mehr; sie stehen
  in `smtp_uebergangen` (Name aus Kompatibilität) und in der Meldung.
- Skripte, die diese Werte per API setzen, müssen `admin_password`
  mitschicken. Die Android-App ändert sie nicht.

**5. Sicherung ohne Klartext am Ziel**

- `scripts/backup.sh` leitet `pg_dump | gzip` und `tar` direkt in `age`; am
  Ziel liegt bis zum Umbenennen nur `….age.teil`, nie Klartext. Für die
  Endmarke bleibt das letzte Kilobyte des Dumps in einem privaten
  Arbeitsordner (`mktemp -d`, 0700, unter `$TMPDIR`), der am Ende
  verschwindet. Dateinamen bleiben gleich; `restore.sh` liest alte und neue
  Sicherungen.
- Bricht die Sicherung ab, bleibt am Ziel nichts liegen (vorher: eine halbe
  `.gz`-Datei, die das Skript erst danach löschte).
- Älteres Klartext-Material aus früheren Abbrüchen am Ziel bitte von Hand
  prüfen: `ls "$ZIEL" | grep -v '\.age$'`.

**6. Wiederherstellen weist psql-Befehle ab**

- `scripts/restore.sh` lehnt einen Dump ab, der ausserhalb der COPY-Daten eine
  Zeile mit `\` trägt (ausser `\restrict`/`\unrestrict` von pg_dump), und
  stellt dem Dump ein eigenes `\restrict <zufall>` voran: psql führt dann gar
  keinen Backslash-Befehl aus. `psql -X` liest keine `.psqlrc`. Nötig ist ein
  psql ab 16.10/17.6/18.0 — das Image aus `compose.yaml` hat ihn.

**7. Mehrere Web-Prozesse: Token-Widerruf sofort**

- Ein Widerruf (Abmelden, Löschen, Passwortwechsel, Faktor) meldet sich über
  `NOTIFY token_widerrufen`; jeder Web-Prozess leert seinen Token-Speicher.
  Mit einem Web-Prozess ändert sich nichts.

**8. Ohne APP_BASE_URL im Betrieb**

- Mit `NODE_ENV=production` und ohne `APP_BASE_URL` schreibt der Web-Prozess
  beim Start eine Fehlerzeile (`❌ [start] APP_BASE_URL fehlt im Betrieb …`):
  Der Host-Filter gegen DNS-Rebinding ist dann aus. Er startet trotzdem —
  `compose.yaml` setzt die Variable immer; wer ohne Compose startet, sollte
  sie setzen. (Seit Abschnitt 38, Punkt 5: Startverbot.)

## 38. Runde 12 – Neue E-Mail-Adresse erst nach Bestätigung, Rechte und Startverbot

**1. Eine geänderte E-Mail-Adresse gilt erst nach dem Link**

- `PUT /api/v1/auth/profile` mit neuer Adresse trägt sie nur noch als
  *ausstehend* ein (neue Spalten `users.email_neu`, `email_neu_token`,
  `email_neu_bis`, Migration 0096). Der Link (24 Stunden) geht an die neue
  Adresse, ein Hinweis an die bisherige. Bis zum Klick gelten die bisherige
  Adresse, ihre Anmeldung und ihre Mails weiter; das Konto bleibt benutzbar.
- Beim Einlösen wird erneut geprüft, ob die Adresse frei ist. Ist sie
  inzwischen vergeben, antwortet `POST /auth/email-bestaetigen` mit
  `email_vergeben`, und die ausstehende Adresse fällt weg.
- `GET /api/v1/auth/profile` liefert zusätzlich `email_neu` (optional, `null`
  ohne Antrag); die Weboberfläche zeigt sie unter dem Feld. Die Android-App
  liest das Feld nicht; nach dem Speichern zeigt sie die bisherige Adresse,
  bis der Link geöffnet ist.
- Vergeben ist eine Adresse nur noch, wenn sie bestätigt ist, einem Verwalter
  oder einem Konto ohne offene Registrierung gehört, oder einer offenen
  Registrierung, die jünger als 24 Stunden ist. Eine ältere, nie bestätigte
  Registrierung räumt eine neue Registrierung (oder Bestätigung) mit derselben
  Adresse ab; sie war nie benutzbar. *Passwort vergessen* findet nur noch
  Konten mit bestätigter Adresse.
- Ohne Mailversand (kein SMTP, keine `APP_BASE_URL`) wird eine neue Adresse
  nie gültig. Im Konsolenmodus (ohne SMTP) steht der Link nur mit
  `MAIL_KONSOLE_MIT_TOKEN=1` lesbar im Server-Protokoll.

**2. Altbestand: unbestätigte Adressen werden ausstehend**

- Migration 0096 verschiebt jede unbestätigte Adresse, die nicht zu einer
  offenen Registrierung gehört, nach `email_neu` (`users.email` wird leer).
  Ein noch gültiger Link gilt weiter. So eine Adresse stammte aus einer
  Profiländerung und konnte einer fremden Person gehören; gelöscht wird nichts.
- Diese Konten melden sich danach ohne Adresse an (vorher waren
  Nicht-Verwalter bis zur Bestätigung gesperrt). Verwalter darunter bekommen
  Verwalter-Mails erst wieder nach der Bestätigung.
- Der Start meldet Konten mit ausstehender Adresse ohne gültigen Link:
  `⚠️ [konto] … nie bestätigten Adresse (IDs …)`. Abhilfe: Die Adresse im
  Profil erneut eintragen, dann kommt ein neuer Link. Nachsehen:
  `SELECT id, username, email_neu FROM users WHERE email_neu IS NOT NULL;`

**3. Erster API-Schlüssel ohne Passwort nur im Einrichtungsassistenten**

- Einen bisher leeren Rebrickable-, Brickset- oder BrickLink-Schlüssel setzt
  ein Verwalter ohne Passwort nur noch, solange die Einrichtung nicht
  abgeschlossen ist (`einrichtung_erledigt`). Danach fragt auch der erste
  Schlüssel nach dem Passwort (`aktuelles_passwort_erforderlich`).

**4. Hochgeladene Dateien nur für den Dienst lesbar**

- Der Entrypoint setzt `umask 077`: Was der Dienst unter `./data` neu anlegt,
  ist 0600 bzw. 0700. Bei jedem Start zieht er `data/uploads` nach
  (`chmod -R go-rwx`, als `brickinv`). Der Upload selbst setzt Datei 0600 und
  Ordner 0700, auch ohne Entrypoint; ohne Docker einmal von Hand:
  `chmod -R go-rwx data/uploads`.
- `backup.sh` liest neue Dateien unter `./data` daher nur als root (wie im
  Cron-Beispiel) oder unter der UID von `brickinv`.

**5. Ohne APP_BASE_URL im Betrieb startet der Web-Prozess nicht**

- Mit `NODE_ENV=production`, ohne `APP_BASE_URL` und nicht als `ROLLE=jobs`
  bricht der Start ab (`[start] APP_BASE_URL fehlt im Betrieb … Start
  verweigert`). `compose.yaml` setzt die Variable immer; betroffen ist nur ein
  Start ohne Compose. Wer bewusst ohne Host-Filter laufen will, setzt
  `APP_BASE_URL_FEHLT_OK=1`; dann startet er mit der bisherigen Fehlerzeile.

**6. Anmeldung unter Last**

- Ist die Warteschlange der Passwortprüfungen voll, kommt eine Anmeldung, die
  zuletzt von derselben Adresse (IPv6: /64) mit demselben Namen gelang, vorne
  in die Schlange und wird nicht wegen deren Länge abgewiesen. Eine Flut aus
  fremden Adressen sperrt bekannte Geräte so nicht aus. Nichts zu tun.

## 39. Runde 13 – Registrierung ohne Adresssperre, Obergrenzen, Sicherung

**1. Eine Registrierung belegt ihre Adresse erst mit der Bestätigung**

- `POST /api/v1/auth/register` legt die Adresse wie eine Profiländerung nur
  als *ausstehend* ab (`users.email_neu`, Link in `email_neu_token`, 24
  Stunden). `users.email` bleibt bis zum Klick leer. Mehrere offene
  Registrierungen mit derselben Adresse dürfen nebeneinander stehen; die
  erste Bestätigung gewinnt, jede spätere antwortet `email_vergeben`. Damit
  gilt Abschnitt 38.1 („eine offene Registrierung jünger als 24 Stunden
  belegt“) nicht mehr: Eine fremde, unbestätigte Registrierung sperrt
  niemanden.
- Unverändert: Eine offene Registrierung meldet sich nicht an (Absage wie
  ein falsches Passwort), *Passwort vergessen* findet nur bestätigte
  Adressen, der Aufräumlauf löscht offene Registrierungen nach 7 Tagen, und
  die Antwort der Registrierung verrät nichts. Die Mail „Registrierung mit
  deiner E-Mail-Adresse“ geht nur noch an bestätigte Adressen und nennt
  keinen Benutzernamen mehr.
- *Bestätigung erneut senden* schickt einen neuen Link nur, wenn genau eine
  offene Registrierung die Adresse nennt; sonst ginge ein Link zu einem fremd
  angelegten Konto mit. Wer dann keinen gültigen Link hat, registriert sich
  unter einem anderen Namen neu.
- Migration 0097 verschiebt bestehende offene Registrierungen in diese Form
  (ein gültiger Link gilt weiter). `verification_token` und `token_expires`
  werden nicht mehr benutzt. Nichts zu tun; die Android-App registriert
  unverändert (dieselbe Anfrage, dieselbe Antwort).

**2. Höchstens 50 Sitzungen und 50 Tokens je Konto**

- Bei jeder Anmeldung fallen über 50 hinaus die am längsten unbenutzten
  Browser-Sitzungen weg, ebenso bei jedem neuen Token die am längsten
  unbenutzten App-Tokens (ein gerade getauschter in seiner Überlappung zählt
  nicht). Ein so entferntes Gerät muss sich neu anmelden.
- Weiche Grenze: Nach 30 erfolgreichen Anmeldungen in 15 Minuten von
  derselben Adresse mit demselben Konto entfällt der Vorrang aus Abschnitt
  38.6; gesperrt wird nichts.

**3. Passwortprüfung in Worker-Threads**

- bcrypt rechnet nicht mehr im Hauptthread, sondern in höchstens so vielen
  Worker-Threads, wie die Schranke gleichzeitig zulässt (Kerne, mindestens
  2). Sie entstehen erst bei Bedarf; jeder kostet einige MB Speicher und
  einen Thread (innerhalb von `pids_limit` und `mem_limit` reichlich Platz).
  Startet ein Worker nicht, meldet das Protokoll `[bcrypt] Worker-Thread
  startet nicht …`, und geprüft wird wie bisher im Hauptthread.

<a id="backup-vollstaendig"></a>

**4. `backup.sh` bricht ab, statt unvollständig zu sichern**

- Vor dem Dump prüft das Skript, ob alles unter `data/` lesbar ist, und
  bricht sonst mit `data/ ist nicht vollständig lesbar (…)` und Exit 1 ab.
  Ein Fehler von `tar` (auch „Datei hat sich beim Lesen geändert“) beendet
  es ebenfalls mit Exit 1; das halbe Archiv wird entfernt.
- Das Skript muss als **root** oder unter der UID des Dienstes (`brickinv`)
  laufen, weil der Dienst seit Abschnitt 38.4 nur für sich lesbar schreibt.
  Wer es bisher unter einem Benutzer der Gruppe `docker` aufrief, bekommt
  jetzt diesen Fehler statt einer stillen Lücke: Cron-Eintrag auf root
  umstellen (`sudo crontab -e`, Beispiel im Kopf von `scripts/backup.sh`).

**5. `GET /api/v1/sets/info/:nummer` und fremde Platzhalter**

- Ein Katalog-Platzhalter („Set <Nummer>“ ohne Jahr, Thema und Teilezahl),
  den ein anderes Konto beim Erfassen einer unbekannten Nummer anlegte,
  antwortet wie eine nie erfasste Nummer (`im_katalog: false`). Eigene Sets,
  Sets des Haushalts und echte Katalogeinträge antworten wie bisher.

**6. Bewusst unverändert: Vergabeprüfung beim Ändern der Adresse**

- `PUT /profile` meldet weiter `email_vergeben`, wenn eine Adresse bestätigt
  einem anderen Konto gehört. Die Auskunft verlangt Anmeldung, Passwort und
  gegebenenfalls den zweiten Faktor und ist auf 10 je Stunde und Konto
  gebremst; eine stille Antwort liesse den Nutzer dagegen im Unklaren,
  warum seine Adresse nie gilt.

## 40. Runde 14 – Anmeldung hinter Caddy, Bestätigungslink, bcrypt-Pool

**1. Caddy reicht die Anmeldewege ohne Verbindungsgrenze weiter**

- Im Block `(anmeldung)` des `Caddyfile` entfällt `max_conns_per_host 4`
  (Abschnitt 33.5 gilt insoweit nicht mehr). Die Grenze stellte eine Flut aus
  vielen Adressen bei Caddy in eine Schlange ohne Ende, Frist und Vorrang;
  die Schranke des Servers (Vorrang bekannter Anmeldungen aus 38.6, 503
  `server_ausgelastet` bei Überlast) kam nie zum Zug.
- `max_size 16KB` und `request_buffers 32KB` bleiben: Überlange Rümpfe enden
  mit 413, langsame erreichen die App erst vollständig.
- Wer ein eigenes Caddyfile pflegt, streicht dort `transport http {
  max_conns_per_host … }` im Anmeldeblock ebenso. Unter einer Flut sehen
  Clients jetzt schneller 503 statt langer Wartezeit.

**2. Bestätigungsseite nennt das Konto des Links**

- Neu: `POST /api/v1/auth/email-bestaetigen/vorschau` mit `{ token }` antwortet
  `{ success: true, username }`, ohne den Link einzulösen (30 je Stunde und
  Adresse); ein ungültiger Link antwortet 400 `bestaetigungslink_ungueltig`.
- Die Seite `/verify` nennt vor dem Klick den Benutzernamen, angemeldet unter
  einem anderen Konto beide Namen; der Knopf heisst „Ja, „…“ ist mein Konto –
  bestätigen“ und ist bis dahin gesperrt.
- Nennen mehrere offene Registrierungen dieselbe Adresse, trägt die
  Bestätigungsmail einen Hinweis darauf (ohne Namen: Die Mail geht an eine
  unbestätigte Adresse und enthält keinen gewählten Text).
- Unverändert: Eine offene Registrierung meldet sich nicht an (39.1), kann
  also vor der Bestätigung auch keinen zweiten Faktor oder Passkey
  einrichten. Nichts zu tun.

**3. Höchstens 4 bcrypt-Arbeiter, untätige enden**

- Die Zahl der Worker-Threads und der gleichzeitigen Passwortprüfungen ist
  `min(Kerne, cgroup-CPU-Kontingent, 4)`, mindestens 2 (vorher: alle Kerne
  des Hosts, Abschnitt 39.3). Das Kontingent liest der Server aus
  `/sys/fs/cgroup/cpu.max` (v2) oder `cpu.cfs_quota_us` (v1); `cpus:` in
  `compose.yaml` wirkt so mit.
- Optional: `BCRYPT_ARBEITER=<1–64>` setzt die Zahl ausdrücklich (z. B. auf
  einem grossen Host mit vielen gleichzeitigen Anmeldungen); ein Wert
  ausserhalb davon hält den Start an. Jeder Arbeiter belegt gut 12 MB;
  `mem_limit` im Blick behalten.
- Ein Arbeiter ohne Auftrag endet nach 60 s und gibt seinen Speicher frei.

**4. Prüfung eines Haushaltscodes gebremst**

- `POST /api/v1/settings/household/redeem/pruefen` antwortet nach 30
  Prüfungen je Stunde und Konto mit 429 `zu_viele_anfragen`. Nichts zu tun.

## 41. Ein Image für app, jobs und schluessel, gezogen statt gebaut

`compose.yaml` nennt für `app`, `jobs` und `schluessel` jetzt dasselbe Image
`addict85/brickinventory:${BRICK_TAG:-latest}` (`pull_policy: missing`); nur
`app` hat noch `build:`.

- **Ohne weiteres Zutun** holt `docker compose up -d` beim ersten Mal das
  signierte Image von Docker Hub, statt lokal zu bauen. Danach bleibt es, bis
  `docker compose pull` eine neuere Fassung holt. Update also:
  `docker compose pull && docker compose up -d`.
- **Wer selbst baut** (eigene Änderungen am Quelltext), nimmt wie bisher
  `docker compose up -d --build`. Das Dockerfile wird dabei einmal gebaut,
  nicht dreimal; das Ergebnis trägt den Namen des veröffentlichten Images und
  gilt für alle drei Dienste, bis ein `pull` es ersetzt.
- **Fester Stand:** `BRICK_TAG=sha-1a2b3c4` (oder ein Datums-Tag) in `.env`.
- Die alten lokalen Images (`<ordner>-app`, `<ordner>-jobs`,
  `<ordner>-schluessel`) werden nicht mehr benutzt und können mit
  `docker image rm` weg.
- Das Passwort des ersten Verwalters steht beim allerersten Start im
  Protokoll von `app` oder `jobs` (wer zuerst migriert):
  `docker compose logs app jobs | grep -A2 Standard-Admin`. **Überholt durch
  Abschnitt 51:** jetzt im Protokoll von `migration`; die Zeile heisst seit
  Abschnitt 67 „Erstes Administratorkonto erstellt“. `ADMIN_PASSWORD`
  reicht `compose.yaml` nicht durch.

<a id="image-digest"></a>

## 42. Runde 16 – Image nur als geprüfter Digest, Startverbot für Mail-Tokens

**Für jeden Docker-Betreiber einmal zu tun (Punkt 1).** Ohne diesen Schritt
bricht `docker compose` mit „BRICK_IMAGE fehlt in .env“ ab.

**1. Das App-Image kommt nur noch signaturgeprüft und als Digest**

`compose.yaml` zieht `app`, `jobs` und `schluessel` nicht mehr über den
veränderlichen Tag `latest`, sondern über `BRICK_IMAGE` aus `.env`, etwa
`BRICK_IMAGE=addict85/brickinventory@sha256:…`. Ein Tag lässt sich bei Docker
Hub umhängen, ein Digest nicht. Eintragen tut ihn das neue Skript:

```bash
sh scripts/check-image.sh     # im Ordner mit compose.yaml
docker compose up -d
```

Das Skript:

- prüft mit `cosign verify` die Signatur des Tags aus `BRICK_TAG` (Vorgabe
  `latest`) gegen den Workflow `docker-publish.yml` auf `main`;
- übernimmt genau den Digest, den cosign geprüft hat, und schreibt ihn als
  `BRICK_IMAGE` in `.env` (eine alte Zeile `BRICK_IMAGE=` wird ersetzt, die
  Rechte der Datei bleiben);
- zieht danach `schluessel`, `app` und `jobs`. Scheitert die Prüfung, ändert
  es nichts.

**Update ab jetzt:** `sh scripts/check-image.sh && docker compose up -d`
statt `docker compose pull && docker compose up -d`.

**cosign** muss auf dem Docker-Rechner installiert sein: über die
Paketverwaltung oder als einzelne Datei von
<https://github.com/sigstore/cosign/releases> (amd64 und arm64). Die Prüfung
braucht Zugang zu Docker Hub und zu Sigstore, aber nur beim Aufruf des
Skripts, nicht beim Start der Container.

**Ausnahmen, bewusst gesetzt:**

- **Selbst gebaut:** `BRICK_IMAGE=brickinventory:lokal` in `.env`, dann wie
  bisher `docker compose up -d --build`.
- **Ohne Prüfung** (nicht empfohlen): `BRICK_IMAGE=addict85/brickinventory:latest`
  von Hand eintragen. Dann gilt wieder der Tag wie vor dieser Runde.

**2. `MAIL_KONSOLE_MIT_TOKEN=1` verhindert den Start im Betrieb**

Mit `NODE_ENV=production` (Docker, `npm start`) startet der Server mit
`MAIL_KONSOLE_MIT_TOKEN=1` nicht mehr: Rücksetz- und Bestätigungslinks samt
Token landeten in `app_logs`, und jeder Verwalter liest sie dort. Die Zeile aus
`.env` entfernen. Auf einem Entwicklungsrechner (`NODE_ENV=development`) geht es
weiter.

`COOKIE_SECURE=0` bleibt im Betrieb erlaubt (README.md, „Ohne HTTPS“). Der
Server meldet es aber beim Start mit der Warnzeile `⚠️ [start] COOKIE_SECURE=0 …`.

**3. Bremse für Passwortbestätigungen auch je Konto (nichts zu tun)**

Neben den fünf Fehlversuchen je Zugang und Viertelstunde zählt der Server jetzt
höchstens 20 je Konto und Tag, über alle Sitzungen und App-Zugänge. Die Grenze
sperrt nur Zugänge, die selbst falsch geraten haben; eine eigene, saubere
Sitzung bestätigt weiter. Erreicht ein Zugang oder das Konto die Bremse, steht
`bestaetigung_gebremst` im Protokoll, und der Inhaber bekommt höchstens einmal
am Tag eine Mail.

**4. Signatur in der Pipeline (nichts zu tun)**

`docker-publish.yml` signiert den Digest aus der Ausgabe des Pushs
(`imagetools create --metadata-file`), nicht mehr den, auf den der Tag kurz
danach zeigt.

**5. Datenbankrolle (unverändert, zur Kenntnis)** – **Überholt durch Abschnitt 51.**

`brickinventory_app` bleibt Eigentümerin von Datenbank und Schema. Die App
migriert beim Start, und der Katalog-Import arbeitet mit Schattentabellen;
beides braucht Eigentümerrechte. Eine getrennte Migrationsrolle verlangt einen
eigenen Migrationsdienst und einen umgebauten Import. Das kommt in einer
eigenen Runde mit Anleitung.

## 43. Runde 17 – Betrieb ohne NODE_ENV, Caddy selbst gebaut, pgweb entfernt

**Für jeden Docker-Betreiber einmal zu tun:** nach dem Update
`docker compose up -d`. Der erste Lauf baut Caddy (Punkt 1) und braucht dafür
einige Minuten, Netz zu proxy.golang.org und gut 1 GB freien Speicher.

**1. Caddy entsteht auf dem Rechner (`Dockerfile.caddy`)** – **Überholt durch Abschnitt 52.**

Die offizielle Fassung von Caddy brachte Go-Module mit bekannten Lücken mit
(go-jose), und Caddy ist der einzige Dienst mit offenen Ports. `compose.yaml`
baut deshalb `brickinventory-caddy:2.11.8` aus `Dockerfile.caddy`: Bau mit
`xcaddy` im offiziellen Builder-Image, Laufzeit das offizielle Alpine-Image,
beide per Digest. Renovate schlägt neue Digests vor; ein neuer Bau entsteht
mit `docker compose build caddy && docker compose up -d caddy`.

**2. pgweb ist entfernt**

pgweb lief auf Debian 11 ohne Pflege mit über 30 hingenommenen Lücken.
`docker compose --profile tools up -d pgweb` gibt es nicht mehr. Nachsehen
geht mit `psql` als Leserolle (README.md, „Datenbank ansehen“). Die Datei
`./geheimnisse/pgweb_password` wird nicht mehr gebraucht und kann weg;
`pgweb_db_password` bleibt (Passwort der Leserolle). `PGWEB_USER` und
`PGWEB_PASSWORD` aus `.env` entfernen.

**3. Netze, tmpfs, Protokolle (nichts zu tun)**

- Postgres hängt nur noch im internen Netz `db-net` ohne Weg nach draussen,
  app, jobs und db-rolle zusätzlich darin. Postgres läuft `read_only`
  (Daten in `./pgdata18`, Socket als tmpfs).
- Jedes `/tmp` ist ein begrenztes tmpfs ohne Ausführen (`noexec`).
- Docker-Protokolle: `driver: local`, höchstens 5 × 10 MB je Dienst. Ältere
  Zeilen (auch das Startpasswort des ersten Starts) verschwinden mit der
  Rotation; `docker compose up -d` legt die Container dafür neu an.

**4. Ohne `NODE_ENV` gelten die Regeln des Betriebs**

Wer ohne Docker startet (`node dist/server.js`, eigener systemd-Dienst) und
kein `NODE_ENV` setzt, bekommt jetzt dieselben Startverbote wie mit
`production`: kein Start als Datenbank-Superuser (ausser
`DB_SUPERUSER_ERLAUBT=1`), keiner mit `MAIL_KONSOLE_MIT_TOKEN=1`, keiner ohne
`APP_BASE_URL`; 5xx-Antworten nennen keine Interna, das Sitzungs-Cookie ist
`Secure` (über reines http also `COOKIE_SECURE=0` setzen, README.md „Ohne
HTTPS“). Für einen Entwicklungsrechner `NODE_ENV=development`.

Neue Startwarnungen: `HSTS_MAX_AGE=0`, und eine Datenbank auf einem anderen
Rechner ohne `PGSSLMODE=verify-full` (bzw. `sslmode=verify-full` in
`DATABASE_URL`).

**5. Vom Verwalter vergebene Passwörter gelten nur bis zum ersten Wechsel**

Ein Konto, das ein Verwalter anlegt, und ein Passwort, das er für ein anderes
Konto setzt, muss der Inhaber bei der nächsten Anmeldung ersetzen; bis dahin
geht nur der Wechsel selbst (wie beim Startpasswort). Bestehende Konten sind
nicht betroffen.

<a id="datenschluessel-wechseln"></a>

**6. Datenschlüssel wechseln**

Bei Verdacht, dass `./schluessel/datenschluessel` abgeflossen ist:

```bash
sudo sh scripts/rotate-data-key.sh            # alter Schlüssel → datenschluessel.alt, neuer entsteht
docker compose logs app | grep Schlüsselwechsel        # wie viele Werte neu geschrieben sind
sudo sh scripts/rotate-data-key.sh finish      # früher „abschliessen“, geht weiterhin
```

Der Start schreibt alles, was nur der alte Schlüssel öffnet, mit dem neuen neu
(API-Schlüssel, SMTP-Passwort, Faktor-Geheimnisse, Gutscheinnummern, PINs und
PDFs, die Kopien vor Migrationen). Den neuen Schlüssel getrennt sichern
(`BACKUP_SCHLUESSEL_ZIEL`). **Wiederherstellungscodes** des zweiten Faktors
sind nur als HMAC gespeichert und lassen sich nicht umrechnen: Sie gelten,
solange `datenschluessel.alt` liegt. Vor dem Abschliessen erzeugt jedes Konto
mit zweitem Faktor neue Codes.

**7. Datenschutz (nichts zu tun)**

- Kopien `vor_migration_*` verfallen nach 30 Tagen; ein gelöschtes Konto
  verschwindet auch aus ihnen.
- Das Verwaltungsprotokoll behält Einträge ein Jahr; der Name eines
  gelöschten Kontos verschwindet beim nächsten täglichen Aufräumen.
- Unbekannte Anmeldenamen (oft vertippte Passwörter) stehen in
  `rate_limit_attempts` nur noch als HMAC.
- `backup.sh` sichert Sitzungen, Anmeldezähler und Protokollzeilen nur als
  leere Tabellen und die Kopien vor Migrationen gar nicht.
- Erfolgreiche Anmeldungen stehen als `[anmeldung] anmeldung_erfolgreich`
  (Konto, Adresse, Weg) im Protokoll, Kontoänderungen als `[konto] <art>`.

**8. Pipeline (nichts zu tun)**

`docker-publish.yml` baut das signierte Image ohne Cache und prüft den Digest
vor der Signatur mit Trivy; `web-ci.yml` prüft die Registry-Signaturen der
npm-Pakete (`npm audit signatures`).

## 44. Nachbesserungen aus dem Betrieb

- **Katalog-Import:** Set-Nummern ohne Versionsendung in der Rebrickable-Datei
  (etwa in `inventories.csv`) brechen den Import nicht mehr ab; sie bekommen
  wie im übrigen Bestand `-1`. Nichts zu tun, der nächste Abgleich lädt alles.
- **`db-rolle` übernimmt auch die Kopien `vor_migration_*`.** Wer die App-Rolle
  schon von Hand eingerichtet hat und beim Start „must be owner of schema
  vor_migration_…“ sah: `postgres/app-role.sh` einmal erneut ausführen
  (Abschnitt 29) oder einfach `docker compose up -d`.
- **TLS-Warnung zur Datenbank:** Ein Hostname ohne Punkt (Docker-Dienst oder
  -Container wie `db-brickinventory`) gilt als derselbe Rechner und löst die
  Warnung nicht mehr aus. Eine Adresse oder ein Name mit Domain weiter schon.
- **Preislauf am Tageslimit:** Eine Zeile im Protokoll statt einer je Set; die
  übrigen Sets folgen im nächsten Lauf.
- **Harter Abbruch eines Job-Prozesses** (Speicher, Strom): Seine laufenden
  Aufträge, etwa der Katalog-Abgleich, übernimmt der nächste Start sofort statt
  nach fünf Minuten. Aufträge, die noch die Version vor diesem Update belegt
  hat, laufen wie bisher erst nach ihrer Frist weiter.

<a id="stichtag-0050"></a>

## 45. Stichtag Migration 0050: frühere Startstufen entfernt

Eine neue Installation entsteht aus `db/base.sql` und den jüngeren
Migrationen; eine bestehende bekommt nur ihre offenen Migrationen. Den
Sonderweg für Datenbanken **älter als Migration
`0050-teilezaehler-nur-bestehende-konten.sql`** (die früheren Startstufen aus
`db/altbestand/startstufen.sql`) gibt es nicht mehr.

- **Ab 0050 (jede Installation seit Ende Oktober 2026): nichts zu tun.**
- **Älter als 0050:** Der Start bricht mit „Die Datenbank ist älter als
  Migration 0050…“ ab, bevor er etwas ändert. Zuerst auf eine Fassung **vor**
  diesem Abschnitt aktualisieren (etwa `main` bei `a529cb3`), einmal starten,
  bis „Schema aktuell“ im Log steht, dann auf diese Fassung.

Welcher Stand vorliegt:

```
docker compose exec postgres psql -U brickinventory -c "SELECT max(name) FROM schema_migrations"
```

## 46. Runde 18 – QR-Kopplung mit Bestätigung, Fingerabdruck der Wurzel, Startpasswort

- **QR-Anmeldung der App:** Der Scan allein gibt keinen Zugang mehr. Die App
  zeigt nach dem Scan einen sechsstelligen Code; im Browser, in dem der
  QR-Code erzeugt wurde, erscheint „Gerät … möchte sich koppeln“. Erst wenn
  dort der Code eingetippt ist, bekommt die App ihren Zugang (drei falsche
  Codes lehnen ab). **Die App muss mit diesem Update aktualisiert werden**;
  eine ältere Fassung meldet nach dem Scan „QR-Anmeldung fehlgeschlagen“, die
  Anmeldung mit Passwort geht weiter. Migration 0102 verwirft offene QR-Codes.
- **Wurzelzertifikat über HTTP:** `/ca.crt` bleibt über `http://` erreichbar,
  weil ein Gerät die Datei braucht, bevor es HTTPS vertraut (Android, iOS und
  Windows installieren eine heruntergeladene Datei). Port 80 liefert nur noch
  `GET`/`HEAD` auf genau diese Datei, alles andere leitet auf die feste
  HTTPS-Adresse um; über HTTP heisst sie
  `brickinventory-ca-fingerabdruck-pruefen.crt`. Vor dem Installieren den
  **SHA-256 des Zertifikats**, den das Gerät zeigt, mit dem Wert vergleichen,
  den die angemeldete Oberfläche (Einstellungen → Server-Zertifikat, auch
  neben dem QR-Code) oder `docker compose logs caddy | grep Fingerabdruck`
  nennt. Bisher zeigte die Oberfläche nur den SHA-256 des öffentlichen
  Schlüssels (den Pin der App); den zeigt kein Gerät.
- **Startpasswort des ersten Verwalters:** steht nicht mehr im Container-Log,
  sondern in `data/admin-startpasswort.txt` (nur für den Dienst lesbar):
  `docker compose exec app cat /app/data/admin-startpasswort.txt`. Die Datei
  verschwindet mit dem ersten Passwortwechsel. Ist `./data` nicht schreibbar,
  bricht der allererste Start ab, statt ein Konto ohne bekanntes Passwort
  anzulegen.
- **Widerruf eines Geräts** wirkt in allen Web-Prozessen sofort. Fällt die
  Benachrichtigung zwischen den Prozessen aus (Datenbankverbindung weg), prüft
  jeder Prozess jeden Token wieder an der Datenbank, bis sie zurück ist.
- **CSP-Berichte:** Der Browser meldet Verstösse an `/csp-bericht`; sie stehen
  als `[csp] …` im Protokoll von `app` (gedrosselt).

### Ausserhalb des Codes (offen)

- **GitHub-Environment-Schutzregeln** für die Veröffentlichung des Images
  (Pflicht-Prüfer, nur geschützte Zweige) lassen sich nicht aus dem Baum
  setzen: In den Repository-Einstellungen unter *Environments* einrichten.
- **Externer Penetrationstest:** steht aus; die interne Prüfung ersetzt ihn
  nicht.

## 47. Geräte abmelden mit Passwort, Caddy ohne root

- **Ein anderes Gerät abmelden** (Einstellungen → Angemeldete Geräte, App:
  Konto → Geräte) verlangt jetzt das Passwort und bei aktivem zweitem Faktor
  den Code. Ein erbeuteter App-Zugang kann so die übrigen Geräte nicht mehr
  aussperren. Das eigene Gerät meldet sich weiter ohne Passwort ab. Die
  Adresse nimmt nur noch die volle Kennung aus der Liste (16 Zeichen), kein
  Präfix. „Alle anderen abmelden“ ist eine einzige bestätigte Anfrage. Der
  Inhaber bekommt jeweils eine Hinweis-Mail. **Die App muss mit diesem Update
  aktualisiert werden**; eine ältere Fassung bekommt beim Abmelden eines
  anderen Geräts „Aktuelles Passwort falsch“.
- **Bilder unter `/images/`** gelten wie die übrigen Dateien erst nach
  Passwortwechsel bzw. eingerichtetem zweitem Faktor, wo diese Pflicht ist.
- **Diagnose-Proben** `/api/v1/admin/img-probe` und `/api/v1/admin/price-probe`
  nehmen nur noch `POST` mit JSON (`{"url": …}` bzw. `{"set": …, "live": true}`):
  Ein Link auf einer fremden Seite löst sie nicht mehr aus.
- **Caddy läuft ohne root** als `10443:10443`, ohne jede Capability; die Ports
  80/443 gibt `net.ipv4.ip_unprivileged_port_start=0` im Container frei. Der
  neue Dienst `caddy-rechte` übergibt bei jedem `up` `./caddy/data`,
  `./caddy/config`, das Volume `ca-wurzel` und `./caddy/ca/zwischen.key` an
  diese Kennung und endet. Nichts von Hand zu tun: `docker compose up -d`
  genügt. Nach `scripts/setup-ca.sh` wie bisher `docker compose up -d
  caddy` (nicht `restart`), damit `caddy-rechte` den neuen Schlüssel übergibt.

## 48. Set-Stammdaten nur noch aus `rb_sets` (Migration 0105)

- **Was die Migration tut:** Name, Jahr, Thema und Teilezahl eines Sets stehen
  nur noch in `rb_sets` (Thema über `theme_id` → `rb_themes`). Sets, die bisher
  nur `set_catalog` kannte (vor dem ersten Rebrickable-Abgleich erfasst, Promo,
  Gear …), legt sie dort mit `herkunft = 'api'` an, das Thema über seinen Namen
  (unbekannt bleibt es leer, bis der Abgleich die Themen bringt).
  `set_catalog` verliert die Spalten `name`, `year`, `theme`, `pieces`, hängt per
  Fremdschlüssel an `rb_sets` und behält Bild, Brickset-ID und Figurenzahl.
  Sammlung, Merkliste, Preisalarm und Export zeigen weiter Name, Jahr und Thema;
  die API antwortet mit denselben Feldern, die App muss nicht aktualisiert werden.
- **Der erste CSV-Abgleich danach** legt für jedes Set des Rebrickable-Katalogs
  eine `set_catalog`-Zeile an. `rb_sets` wird abgeglichen statt getauscht: Neues
  kommt hinzu, Geändertes wird übernommen, Verschwundenes entfällt – ausser ein
  Konto hält das Set im Bestand, auf der Merkliste oder im Preisalarm; dann bleibt
  es als `herkunft = 'api'`.
- **Set-Bilder unter `/images/sets/`** gehen an jedes angemeldete Konto, nicht
  mehr nur an Konten, die das Set führen. Lädt der Bild-Proxy ein Set-Bild (auch
  aus dem Reiter Katalog), trägt er `image_local` und `image_url` ein; die
  Katalogsuche nennt danach die lokale Datei. Anleitungen bleiben auf den eigenen
  Bestand beschränkt.
- `postgres/app-role.sh` (Leserolle) kennt die geänderten Spalten; `docker
  compose up -d` spielt es wie gewohnt ein.

## 49. Geräteschlüssel nur mit Android Key Attestation (Migration 0106)

- **Was sich ändert:** Die App hinterlegt ihren Geräteschlüssel für den
  Schrittschutz (Gutschein-PIN, Verwaltung, zweiter Faktor) nur noch mit seiner
  Attestierungskette. Der Server prüft, dass die Kette bis zu einer Google-Wurzel
  reicht (`src/devices/attestation/googleRoots.ts`, Quelle und SHA-256 dort),
  dass sie die Nonce des Servers trägt (`POST /api/v1/geraet/schluessel/nonce`,
  einmalig, nur in den ersten 10 Minuten eines Zugangs), dass der Schlüssel im
  TEE oder StrongBox entstand und bei jeder Benutzung nur nach Gerätesperre oder
  starker Biometrie signiert, und dass er der App mit `PASSKEY_ANDROID_PAKET`
  und einem Fingerabdruck aus `PASSKEY_ANDROID_ZERTIFIKATE` gehört. Ein Zugang
  aus der QR-Kopplung bekommt seine Nonce schon bei der Abholung und keine
  weitere.
- **Zu tun:** `PASSKEY_ANDROID_ZERTIFIKATE` setzen (wie für Passkeys,
  `.env.example`), falls noch nicht geschehen. **Ohne Fingerabdruck nimmt der
  Server keinen Geräteschlüssel mehr an**; heikle Schritte gehen dann in der App
  nicht, in der Webapp weiter. Das Protokoll nennt den Grund jeder Abweisung
  (`[geraet] Attestation von Konto … abgewiesen: fremde_signatur`).
- **Übergang:** Bereits hinterlegte Schlüssel (ohne Attestation) gelten bis
  zum **1. Februar 2027** (`GERAETESCHLUESSEL_ALT_BIS`; ein früheres Datum
  schaltet sie früher ab). Danach meldet sich in der App neu an, wer es bis dahin
  nicht getan hat; die neue Anmeldung hinterlegt einen attestierten Schlüssel.
  Eine ältere App ohne Attestation kann nach dem Update des Servers keinen neuen
  Schlüssel mehr hinterlegen: zuerst die App aktualisieren.
- **Geräte ohne Attestation** (sehr alte oder veränderte Geräte, Emulatoren)
  bekommen in der App eine Meldung und führen heikle Schritte in der Webapp aus.
- **Widerrufsliste** (**überholt durch Abschnitt 60**, dort wird sie geprüft):
  Die Liste widerrufener Attestierungsschlüssel
  (`https://android.googleapis.com/attestation/status`) prüft der Server nicht,
  er bräuchte dafür Zugang ins Internet. Ein widerrufener Schlüssel eines
  kompromittierten Geräts käme durch, bräuchte aber weiterhin einen Token in
  seinen ersten 10 Minuten.
- **QR-Anmeldung:** Die App zeigt nach der Bestätigung im Browser Benutzername
  und Server und übernimmt den Zugang erst nach einem Ja
  (`POST /api/v1/auth/qr-login/abholen` mit `vorschau: true`; ein Nein geht an
  `/qr-login/verwerfen` und lehnt die Kopplung ab). Ältere Apps holen den Token
  wie bisher direkt ab.
## 50. `./data` richtet ein eigener Dienst ein, `app` und `jobs` ohne root

**Nichts von Hand zu tun:** `sh scripts/check-image.sh && docker compose up -d`.

- Der neue Dienst `daten-rechte` (dasselbe Image wie `app`) übergibt `./data`
  bei jedem `up` an `brickinv` – Eigentümer reparieren, Marke, Unterordner –
  und endet. Er läuft als root, aber ohne Netz und mit nur `./data`
  eingehängt. `app` und `jobs` warten auf ihn und laufen danach als
  `brickinv` ohne jede Capability; ihr Entrypoint hat keinen root-Schritt mehr.
  Vorher richtete der Entrypoint von `app` und `jobs` als root ein, während
  der jeweils andere Container schon in `./data` schreiben konnte.
- **`BRICKINV_CHOWN`** (`auto`, `always`, `never`) gilt jetzt für
  `daten-rechte`: in `.env` setzen, nicht mehr unter `environment:` von
  `app`. Wer es dort eingetragen hatte, verschiebt die Zeile.
- `docker compose logs daten-rechte` zeigt, was er getan hat.
- Ein einzelnes `docker run` ohne compose startet weiter als root, richtet
  `/app/data` selbst ein und gibt die Rechte dann an `brickinv` ab.

<a id="migrationsrolle"></a>

## 51. Migrationsrolle getrennt von der Laufzeitrolle

**Für jeden Docker-Betreiber einmal zu tun.** Ohne die Schritte bricht
`docker compose up` bei `db-rolle` mit „DB_MIGRATION_PASSWORD fehlt“ ab;
`app` und `jobs` starten dann nicht.

Bisher besaß `brickinventory_app` Datenbank, Schema und Tabellen: Ein
Einbruch in die App hätte Tabellen ändern oder löschen können. Jetzt:

- **`brickinventory_migration`** (neu) besitzt Datenbank, Schema `public`,
  alle Tabellen, Funktionen und die Kopien vor Migrationen. Ihr Passwort
  (`./geheimnisse/db_migration_password`) kennt nur der neue einmalige Dienst
  **`migration`**: Er spielt beim ersten Start das Grundschema samt erstem
  Verwalter ein, danach bei jedem `up` offene Migrationen, räumt abgelaufene
  Kopien weg und endet. Er hängt nur am internen Netz der Datenbank.
- **`brickinventory_app`** (Laufzeitrolle von `app` und `jobs`) darf nur
  noch Zeilen lesen, schreiben und löschen, Sequenzen weiterzählen und
  temporäre Tabellen anlegen (der Katalog-Import tauscht über eine temporäre
  Schattentabelle); ab PostgreSQL 17 dazu `MAINTAIN` für VACUUM/ANALYZE.
  Kein `CREATE`, `ALTER`, `DROP`, `TRUNCATE`. Was die Migrationsrolle künftig
  anlegt, bekommt diese Rechte über Default Privileges ohne erneuten Lauf.
- `app` und `jobs` warten auf `migration`. Finden sie offene Migrationen
  oder eine leere Datenbank, starten sie nicht und nennen den Dienst.
- Das Startpasswort des ersten Verwalters schreibt jetzt `migration`:
  `docker compose logs migration`, die Datei liegt wie bisher in
  `data/admin-startpasswort.txt`.

**Schritt für Schritt** (im Ordner mit `compose.yaml`, nach dem Update der
Dateien):

```bash
sh scripts/check-image.sh        # neues Image (Abschnitt 42)
sh scripts/separate-roles.sh       # Schritte 1–4 unten, wiederholbar
```

`scripts/separate-roles.sh` tut der Reihe nach, und jeder Schritt lässt
stehen, was schon passt:

1. `scripts/setup-secrets.sh`: legt `geheimnisse/db_migration_password`
   an, falls es fehlt (zufällig; `db-rolle` setzt es bei jedem Lauf, ein
   neues passt also auch zu einer bestehenden Datenbank).
2. `docker compose up -d postgres` und `docker compose run --rm db-rolle`:
   legt die Migrationsrolle an und übergibt ihr Datenbank, Schema und alle
   Objekte, auch die bisher der App-Rolle gehörenden. Die Rechte der
   Laufzeitrolle werden in einer Transaktion neu gesetzt.
3. `docker compose run --rm migration`: spielt offene Migrationen als
   Migrationsrolle ein.
4. Prüft als Superuser: kein Objekt in `public` gehört jemand anderem als der
   Migrationsrolle, die Laufzeitrolle hat kein `CREATE` auf `public`, darf
   aber in `users` schreiben. Danach `docker compose up -d`.

Von Hand geht dasselbe mit genau diesen Befehlen. Prüfen lässt es sich
jederzeit:

```bash
docker compose exec postgres psql -U brickinventory -d brickinventory -c \
  "SELECT pg_get_userbyid(relowner), count(*) FROM pg_class WHERE relnamespace = 'public'::regnamespace GROUP BY 1"
```

**Sicherung und Wiederherstellung:** `scripts/backup.sh` bleibt, wie es
war. `scripts/restore.sh` spielt den Dump jetzt als Migrationsrolle ein (wie
bisher mit `\restrict` und ohne Besitzerzeilen), richtet danach mit
`db-rolle` die Rechte nach, lässt `migration` laufen und startet `app` und
`jobs` neu. Ein Dump von vor dieser Umstellung lässt sich ebenso einspielen.

**Ohne Docker** (`npm start` mit eigener Datenbank) ändert sich nichts: Eine
Rolle, die das Schema ändern darf, migriert beim Start wie bisher selbst.
Wer die Trennung auch dort will, ruft `postgres/app-role.sh` als Superuser
mit `DB_MIGRATION_PASSWORD` auf und startet einmal
`node dist/startup/migrate.js` als Migrationsrolle, den Server danach als
`brickinventory_app`.

<a id="caddy-image"></a>

## 52. Caddy als signiertes Image per Digest

**Für jeden Docker-Betreiber einmal zu tun:** `sh scripts/check-image.sh`,
dann `docker compose up -d`. Ohne diesen Schritt bricht `docker compose` mit
„CADDY_IMAGE fehlt in .env“ ab.

- `docker-publish.yml` baut `Dockerfile.caddy` jetzt neben dem App-Image für
  amd64 und arm64, ohne Cache, prüft den Digest mit Trivy (behebbare Lücken
  ab high halten die Veröffentlichung auf), signiert ihn mit cosign keyless
  und hängt Herkunft (SLSA) und Stückliste an – wie beim App-Image. Name:
  `addict85/brickinventory-caddy`, dieselben Tags wie das App-Image.
- `compose.yaml` nimmt für `caddy` und `caddy-rechte` `CADDY_IMAGE` aus
  `.env` statt eines lokal gebauten `brickinventory-caddy:2.11.8`
  (`pull_policy: build` entfällt). `scripts/check-image.sh` prüft beide
  Images gegen dieselbe Identität (`docker-publish.yml` auf `main`) und
  denselben Aussteller, trägt erst danach beide Digests ein
  (`BRICK_IMAGE=…`, `CADDY_IMAGE=addict85/brickinventory-caddy@sha256:…`) und
  zieht sie. Scheitert eine Prüfung, ändert es nichts.
- Von Hand prüfen:
  `cosign verify addict85/brickinventory-caddy:latest --certificate-identity
  https://github.com/addict85/BrickInventory/.github/workflows/docker-publish.yml@refs/heads/main
  --certificate-oidc-issuer https://token.actions.githubusercontent.com`.
- **Selbst bauen** bleibt möglich: `CADDY_IMAGE=brickinventory-caddy:lokal`
  in `.env`, dann `docker compose up -d --build`. Das alte lokale Image
  `brickinventory-caddy:2.11.8` wird nicht mehr benutzt (`docker image rm`).


<a id="heimnetz-sperre"></a>

## 53. Kein Weg ins Heimnetz (optional, DOCKER-USER)

**Nichts zu tun, wenn alles bleiben soll, wie es ist.** Was compose.yaml
selbst begrenzt:

- `postgres`, `db-rolle` und `migration` hängen nur am Netz `db-net`
  (`internal: true`): kein Weg nach draussen, weder ins Internet noch ins LAN.
- `schluessel`, `daten-rechte` und `caddy-rechte` laufen ohne Netz
  (`network_mode: none`).
- `app` und `jobs` brauchen das Internet (Rebrickable, BrickLink, Mail,
  Bilder), `caddy` für Let's Encrypt (`BRICK_TLS=acme`). Docker kann für sie
  nicht „Internet ja, Heimnetz nein“ unterscheiden. Die Abrufe der App prüfen
  ihr Ziel zwar selbst, eine Regel am Docker-Rechner fängt aber auch ab, was
  an dieser Prüfung vorbeikäme.

**Optional: Ausgang ins LAN sperren.** Docker lässt Regeln in der Kette
`DOCKER-USER` stehen und wertet sie vor seinen eigenen aus. Das Netz von
`app`, `jobs` und `caddy` ist fest `172.28.73.0/24` (compose.yaml). Als root
auf dem Docker-Rechner, mit der Adresse des eigenen Routers statt
`192.168.1.1`:

```bash
N=172.28.73.0/24 ROUTER=192.168.1.1
iptables -N BRICK-LAN 2>/dev/null || iptables -F BRICK-LAN
# Antworten auf Verbindungen von aussen (Caddy), Verkehr im eigenen Netz, DNS über den Router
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

Die Befehle sind wiederholbar (eigene Kette, die bei jedem Lauf neu gefüllt
wird). Hinweise:

- **Mailserver oder anderes im LAN**, das die App erreichen soll: vor der
  Schleife `iptables -A BRICK-LAN -d <adresse> -p tcp --dport <port> -j RETURN`.
- **Dienste auf dem Docker-Rechner selbst** deckt `DOCKER-USER` nicht ab
  (Kette INPUT); dafür die Firewall des Rechners.
- **IPv6:** compose.yaml schaltet IPv6 für das Netz nicht ein. Wer es tut,
  braucht dieselben Regeln mit `ip6tables` (`fc00::/7`, `fe80::/10`).
- **Nach einem Neustart** sind die Regeln weg: `iptables-persistent`
  (Debian/Ubuntu, `netfilter-persistent save`) oder ein systemd-Dienst, der
  die Befehle nach `docker.service` ausführt. Mit der nftables-Fassung von
  Docker gilt dasselbe sinngemäss für dessen `DOCKER-USER`-Kette.
- **Prüfen:** `docker compose exec app node -e "require('net').connect(80, '$ROUTER').on('error', e => console.log(e.code))"`
  meldet `ECONNREFUSED`; eine Seite im Internet lädt weiter (Katalog-Abgleich).
- **Rücknahme:** `iptables -D DOCKER-USER -s 172.28.73.0/24 -j BRICK-LAN`.

## 54. `catalog_cache` nur noch Abrufstand, Bild nur aus `set_catalog` (Migration 0108)

- **Was die Migration tut:** `catalog_cache` verliert `name`, `year`, `theme`,
  `pieces` und `image_url` und behält nur `is_gear`, `bl_type` und `fetched_at`
  (was BrickLink über eine Nummer sagt und wann gefragt wurde). Vorher zieht um,
  was nur dort stand: Sets mit echten Angaben kommen als `herkunft = 'api'` nach
  `rb_sets` (bestehende `api`-Zeilen bekommen nur ihre leeren Felder ergänzt,
  CSV-Zeilen bleiben unberührt); fehlt in `set_catalog` die Bildadresse, kommt
  sie aus `rb_sets.set_img_url`, sonst aus dem alten Abrufspeicher.
- **Danach** schreibt jeder Einzelabruf bei Rebrickable (Erfassen, Barcode) nach
  `rb_sets`/`set_catalog`; der CSV-Abgleich trägt die Bildadresse des CSV in
  `set_catalog` ein, wo dort keine steht. Sammlung, Merkliste, Katalogsuche und
  Set-Detail lesen das Bild nur noch aus `set_catalog`.
- Nichts von Hand zu tun; die API antwortet mit denselben Feldern.

## 55. Zustand und Auftragsart von der Datenbank geprüft (Migration 0109)

- **Zustand:** Merkliste, Preisalarme und alle Preisspeicher und -verläufe
  (Sets, Teile, Figuren) nehmen nur noch `N` oder `U`. Vorher berichtigt die
  Migration andere Schreibweisen derselben Angabe (`n`, `u `) in Merkliste und
  Preisalarm, wenn es den richtigen Eintrag nicht schon gibt; was danach nicht
  passt, entfällt (Preisspeicher füllt der nächste Abruf).
- **Auftragsarten** stehen in der neuen Tabelle `auftrags_arten`; `auftraege`
  und `auftrag_pausen` verweisen per Fremdschlüssel darauf. Aufträge und Pausen
  einer unbekannten Art (keine Anwendung hätte sie bearbeitet) entfallen. Eine
  neue Art braucht künftig eine Migration.
- Die Leserolle (`postgres/app-role.sh`) darf `auftrags_arten` lesen; `docker
  compose up -d` spielt das wie gewohnt ein. Sonst nichts von Hand zu tun.

<a id="ein-web-prozess"></a>

## 56. Genau ein Web-Prozess je Datenbank

- Drossel, PDF-Tickets, Gutschein-Abfragen, Kontoschranke und der
  Token-Zwischenspeicher liegen im Speicher des Web-Prozesses. Der Web-Prozess
  (`ROLLE: web` oder `beides`) hält deshalb eine Datenbanksperre, solange er
  lebt. Ein zweiter wartet bis zu 20 s auf das Ende des ersten (Neustart,
  Deploy) und beendet sich dann mit „Ein zweiter Web-Prozess … läuft schon“.
- Wer `app` mehrfach betreibt (etwa `docker compose up --scale app=2`), sieht
  diese Meldung; es bleibt bei einem `app` und einem `jobs`. Sonst nichts von
  Hand zu tun.

## 57. Image startet als `brickinv`; Proxy vor Caddy

- Das App-Image startet jetzt ohne `--user` als `brickinv`, nicht mehr als
  root. Mit compose ist nichts zu tun: `schluessel` und `daten-rechte` laufen
  dort ausdrücklich als root, `app`, `jobs` und `migration` als `brickinv`.
  Wer das Image mit einem einzelnen `docker run` betreibt und `/app/data`
  vom Entrypoint einrichten lässt, startet es dafür mit `--user root`; der
  Entrypoint gibt die Rechte danach an `brickinv` ab.
- **Nur mit einem Proxy vor Caddy** (z. B. Nginx Proxy Manager): dessen
  Adresse, wie Caddy sie sieht, als `VORGELAGERTER_PROXY=…` in `.env`
  eintragen und `docker compose up -d` (README.md, „Proxy vor Caddy“). Ohne
  die Angabe sahen App und Anmeldesperre alle Clients unter der Adresse dieses
  Proxys. Ohne Proxy davor ist nichts zu tun; das neue `Caddyfile` verhält sich
  dann wie das alte.

<a id="systemrolle"></a>

## 58. Systemrolle statt Schalter für den Zeilenschutz (Migration 0112)

- Den Zeilenschutz (RLS) der Kontotabellen hob bisher die Einstellung
  `app.system` der Sitzung auf; die kann jede Rolle per `set_config()` setzen,
  auch eine eingeschleuste Abfrage. Jetzt hebt ihn nur noch die neue Rolle
  **`brickinventory_system`** auf (`BYPASSRLS`, sonst dieselben Rechte wie
  `brickinventory_app`). App und Jobs verbinden sich für Aufträge,
  Kontenverwaltung, Anmeldung und Zugangsdaten über sie, sonst wie bisher als
  `brickinventory_app`.
- Neu geschützt: `auftraege` (Aufträge ohne Konto sieht nur die Systemrolle),
  `passkeys`, `webauthn_challenges`, `zweiter_faktor`, `zweiter_faktor_codes`,
  `api_tokens`, `api_tokens_verbraucht`, `qr_login_tokens`,
  `geraete_schluessel`, `geraete_nonces`, `schritt_challenges`,
  `schritt_freigaben`.
- **Docker:** Das Passwort liegt in `./geheimnisse/db_system_password`.
  `sh scripts/check-image.sh` (der übliche Update-Schritt) legt die Datei
  an, wenn sie fehlt; `db-rolle` legt die Rolle bei `docker compose up -d` an
  und setzt das Passwort bei jedem Lauf. Wer selbst baut (`up -d --build`),
  ruft vorher einmal `sh scripts/setup-secrets.sh`. Ohne die Datei
  bricht `docker compose up` mit „bind source path does not exist …
  db_system_password“ ab.
- **Ohne Docker** mit einer Rolle, der die Tabellen gehören: nichts zu tun.
  Mit getrennten Rollen `postgres/app-role.sh` mit `DB_SYSTEM_PASSWORD`
  aufrufen und `PGSYSTEM_USER`/`PGSYSTEM_PASSWORD` setzen; unterliegt die
  Systemverbindung dem Zeilenschutz, verweigert der Start mit Hinweis hierher.

<a id="vorgelagerter-proxy"></a>

## 59. `VORGELAGERTER_PROXY` ist Pflicht; Mail-Links mit `#token=`

- **Von Hand, vor `docker compose up -d`:** in `.env` eine Zeile
  `VORGELAGERTER_PROXY=…` eintragen, sonst bricht compose ab („VORGELAGERTER_PROXY
  in .env setzen …“), und Caddy startet nicht:
  - `VORGELAGERTER_PROXY=keiner`, wenn Caddy direkt erreichbar ist (Ports 80/443
    am Router oder im LAN, kein Nginx Proxy Manager davor). Verhält sich wie
    bisher ohne Angabe.
  - `VORGELAGERTER_PROXY=<Adresse>`, wenn ein Proxy davor steht: seine Adresse,
    wie Caddy sie sieht (README.md, „Proxy vor Caddy“). Wer schon nach Abschnitt
    57 eine Adresse eingetragen hat, muss nichts tun.

  Andere Werte (leer, `private_ranges`, Zeichen ausser Ziffern, `a`–`f`, `.`,
  `:`, `/`) lehnt das Startskript von Caddy ab. Hintergrund: Ohne die Angabe
  teilen sich hinter einem Proxy alle Clients eine Adresse, und Fehlversuche
  eines Fremden sperren die Anmeldung für alle.
- Fällt das trotzdem auf (über eine Stunde nur eine Client-Adresse), steht der
  Hinweis jetzt auch für Verwalter unter **Hintergrundarbeiten**, nicht nur im
  Protokoll. Wer sich von einem Gerät schon angemeldet hat, wird von Fehl-
  versuchen Fremder über dieselbe Adresse nicht mehr ausgesperrt.
- Links in Bestätigungs- und Rücksetzmails tragen den Token im Fragment
  (`/verify#token=…`), das kein Browser an den Server schickt; er landet in
  keinem Zugriffsprotokoll mehr. Links aus schon verschickten Mails
  (`?token=`) gelten weiter und werden beim Öffnen umgeleitet. Nichts zu tun.
- Zweiter Faktor: Nach 20 falschen Codes in 24 Stunden geht die Anmeldung für
  dieses Konto nur noch mit Wiederherstellungscode oder Passkey; der Inhaber
  bekommt sofort eine Mail. Nichts zu tun.

## 60. Widerrufsliste und gesperrter Bootloader bei der Attestation (Migration 0113)

- **Was sich ändert:** Ein Geräteschlüssel wird nur noch angenommen, wenn
  1. kein Zertifikat seiner Kette auf Googles Widerrufsliste steht
     (`https://android.googleapis.com/attestation/status`),
  2. die Attestation einen gesperrten Bootloader (`deviceLocked`) und einen
     verifizierten Start (`verifiedBootState = Verified`) meldet. Geräte mit
     offenem Bootloader oder eigenem ROM mit eigenem Startschlüssel (`SelfSigned`)
     führen heikle Schritte in der Webapp aus.
- **Woher die Liste kommt:** Der Job-Prozess lädt sie als geplanten Auftrag
  `widerrufsliste` beim Start und danach alle sechs Stunden und legt sie in der
  Datenbank ab (`laufzustand`). Eine unlesbare Antwort oder ein Netzfehler lässt
  die letzte gute Liste stehen; der Auftrag erscheint dann unter
  **Hintergrundarbeiten** als gescheitert.
- **Ohne Netz:** Ist die letzte geladene Liste älter als
  `ATTESTATION_WIDERRUF_TAGE` (Vorgabe 7) oder gab es nie eine, nimmt der Server
  **keinen neuen Geräteschlüssel** an (`… abgewiesen: widerrufsliste_fehlt` im
  Protokoll). Schon hinterlegte Schlüssel gelten weiter. Der Job-Prozess braucht
  dafür HTTPS zu `android.googleapis.com`; wer ihn ohne Internet betreibt, kann
  in der App keine Schlüssel mehr hinterlegen und nutzt die Webapp für heikle
  Schritte.
- **Optional:** `ATTESTATION_PATCH_MINDESTENS=JJJJMM` verlangt mindestens diesen
  Sicherheitspatch des Geräts (`… abgewiesen: patchstand_alt`).
- **Zu tun:** nichts, ausser der Job-Prozess erreicht das Internet nicht. Der
  Stichtag für Altschlüssel ohne Attestation (Abschnitt 49, 1. Februar 2027)
  bleibt.

<a id="runde-24"></a>

## 61. Runde 24 – Zugangsdaten, Kontotabellen, Proxy, Passwörter (Migrationen 0114–0116)

- **Zugangsdaten nur für das eigene Konto (0114):** Passkeys, zweiter Faktor,
  Tokens, Geräteschlüssel und Schrittfreigaben sieht die Laufzeitrolle nur noch für
  das Konto der Anfrage, nicht mehr für dessen Unterkonten. Nichts zu tun.
- **Passwort-Hashes und Sitzungen nur über die Systemrolle (0115):** Die
  Laufzeitrolle `brickinventory_app` liest `users.password_hash` nicht mehr und
  `user_sessions` gar nicht; Anmeldung und Sitzungsspeicher laufen über
  `brickinventory_system`. Die Migration setzt die Rechte selbst, `db-rolle`
  (`postgres/app-role.sh`) bei jedem `docker compose up -d` erneut. Wer eigene
  Werkzeuge mit der Laufzeitrolle auf diese Spalte oder die Sitzungstabelle
  zugreifen lässt, nimmt dafür die Systemrolle. Ohne Docker mit getrennten Rollen:
  nach dem Update einmal `postgres/app-role.sh` ausführen.
- **Haushalt (0115):** `account_links`, `account_link_invites` und
  `household_former_links` stehen unter Zeilenschutz. Kopien vor Migrationen
  (`vor_migration_*`) liest die Laufzeitrolle nicht mehr. Nichts zu tun.
- **Proxy-Netze nur noch klein oder bestätigt — vor dem Update prüfen:**
  `TRUST_PROXY` und `VORGELAGERTER_PROXY` nehmen ohne weiteres nur noch einzelne
  Adressen oder Netze bis 8 Adressen (IPv4 `/29`, IPv6 `/120`). Steht in `.env`
  ein weiteres Netz (etwa `172.18.0.0/16`), startet die App nicht („TRUST_PROXY
  enthält …“) bzw. Caddy nicht („… ist zu weit“). Am besten die feste Adresse des
  Proxys eintragen (README.md, „Proxy vor Caddy“); wer das Netz wirklich braucht,
  setzt zusätzlich `PROXY_NETZ_BESTAETIGT=1` in `.env` (höchstens `/16` bzw.
  `/64` wie bisher). Wer nur Adressen oder `keiner` eingetragen hat: nichts zu tun.
- **Verwalter setzt Passwort oder zweiten Faktor zurück (0116):** Danach enden
  alle Anmeldungen und App-Tokens des Kontos, auch beim zweiten Faktor (bisher nur
  beim Passwort). Ist das Konto selbst Verwalter (oder hat es die Rolle in den
  letzten 24 Stunden verloren), gilt die Änderung **erst nach 24 Stunden**: Das
  Konto und alle Verwalter bekommen eine Mail, die Oberfläche nennt den Zeitpunkt.
  Meldet sich das Konto vorher an (Passwort oder Passkey), entfällt die Änderung;
  ebenso, wenn der auslösende Verwalter bis dahin kein Verwalter mehr ist.
  Ausgeführt wird sie im stündlichen Aufräumlauf (Dienst `jobs`). Nichts zu tun.
- **Gesamtgrenze für Uploads:** Eigene Anleitungen und Gutschein-PDFs aller Konten
  zusammen dürfen höchstens `UPLOAD_GESAMT_MB` belegen (Vorgabe 20480 = 20 GB);
  darüber antwortet der Upload mit 507 und der Meldung, den Verwalter zu fragen.
  Wer mehr Platz hat und braucht, setzt den Wert in `.env`. Die Grenze je Konto
  (`UPLOAD_KONTINGENT_MB`, 2048) bleibt.
- **Passwörter als argon2id:** Neue und geänderte Passwörter werden mit argon2id
  gespeichert, vorhandene bcrypt-Hashes bei der nächsten erfolgreichen Anmeldung
  ersetzt. Passwörter dürfen jetzt bis 1024 Zeichen lang sein (bisher 72 Byte).
  Nichts zu tun. **Zurück auf eine ältere Fassung** geht danach nur mit einer
  Sicherung von vorher: Die alte Fassung kennt argon2id nicht, und wer sich
  inzwischen angemeldet hat, käme nicht mehr hinein (Ausweg: „Passwort vergessen“
  oder ein Verwalter setzt das Passwort neu).

<a id="schluessel-behalten"></a>

## 62. Caddy behält seinen Schlüssel; Android-App mit strengeren Vorgaben

- **Caddy:** Das Caddyfile setzt `reuse_private_keys`. Beim Erneuern eines
  Zertifikats (Let's Encrypt alle 60–90 Tage, Caddys CA alle paar Stunden)
  bleibt der Schlüssel derselbe. Grund: Die Android-App pinnt unter einer
  öffentlichen CA zusätzlich den Schlüssel des Servers. Ein neuer Schlüssel
  heisst dort ab dieser Fassung auf Android 11–15 **abtippen** (siehe unten);
  mit diesem Schalter kommt das nur noch vor, wenn jemand den Schlüssel
  bewusst wechselt — und dann fällt es auf. Nachteil: Ein Schlüssel wechselt
  nicht mehr von selbst; nach einem Verdacht wechselt man ihn von Hand.
- **Schlüssel bewusst wechseln** (etwa nach einem Verdacht): Caddy anhalten,
  unter `caddy/data/caddy/certificates/<aussteller>/<BRICK_HOST>/` die Dateien
  `.key`, `.crt` und `.json` löschen, Caddy starten. Danach fragt jede App
  einmal nach; vorher die Geräte informieren.
- **Android-App, neuer Serverschlüssel:** Auf Android 11–15 (ohne erzwungene
  Certificate Transparency) genügt bei einem neuen Schlüssel unter derselben
  öffentlichen CA kein Tipp mehr. Die App verlangt die letzten 24 Hex-Zeichen
  des neuen Schlüssels: im Browser am Rechner das Schloss → Zertifikat →
  *Fingerabdrücke → Öffentlicher Schlüssel (SHA-256)*, oder
  `openssl s_client -connect <BRICK_HOST>:443 </dev/null | openssl x509 -pubkey -noout | openssl pkey -pubin -outform der | openssl dgst -sha256`.
  Ab Android 16 prüft das System CT selbst; dort bleibt es beim bewussten Tipp.
- **Android-App, Daten auf dem Gerät:** Adresse, Benutzername und Herkunft des
  Tokens, Widget-Zahlen und Abmeldeaufträge liegen unter einem Schlüssel, der
  nur bei entsperrtem Gerät arbeitet; Pins tragen keinen Hostnamen mehr im
  Namen; Konto- und Lagerortfilter liegen nur noch im Speicher (nach einem
  Neustart der App wieder „alle“). Die Übernahme läuft beim ersten Start nach
  dem Update von selbst, sobald das Gerät entsperrt ist; das Widget zeigt bis
  zum nächsten Abruf „leer“.
- **Android-App, Token-Tausch:** Bei gesperrtem Gerät tauscht die App ihr Token
  nicht mehr; der Tausch kommt mit dem nächsten Abruf nach dem Entsperren.
  Der Server braucht dafür nichts Neues. Den Geräteschlüssel des Schrittschutzes
  legt die App nur noch mit Attestation an (kein Rückfall bei 404) und, wo
  vorhanden, im StrongBox-Chip.
- **Android-App, App-Sperre:** Neu installiert und mit Displaysperre steht sie
  auf 5 Minuten und wird in der Einrichtung angeboten. Ein Update stellt nichts um.
- **Zu tun:** Caddy neu starten (`docker compose up -d caddy`), damit das
  Caddyfile gilt. Sonst nichts.

<a id="runde-25"></a>

## 63. Runde 25 – Rechte der Laufzeitrolle, Passwort vergessen, Verwaltersitzungen, Dependabot (Migrationen 0117, 0118)

- **Was die Laufzeitrolle schreiben darf (0117):** `brickinventory_app` ändert in
  `users` nur noch Vor- und Nachname; Passwort, Verwalterrecht, aktiv, Adresse,
  Links und Sitzungsversion schreibt nur `brickinventory_system`.
  `global_settings` liest die Laufzeitrolle nur. `verwaltungsprotokoll` ist für
  **beide** Rollen nur noch anfügbar; Einträge über ein Jahr räumt die Funktion
  `verwaltungsprotokoll_aufraeumen()` der Migrationsrolle auf, die nur die
  Systemrolle aufrufen darf (stündlicher Aufräumlauf wie bisher). Die Migration
  setzt die Rechte selbst, `db-rolle` bei jedem `docker compose up -d` erneut.
  **Ohne Docker mit getrennten Rollen:** nach dem Update einmal
  `postgres/app-role.sh` ausführen. Wer eigene Werkzeuge mit der Laufzeitrolle in
  `users`, `global_settings` oder `verwaltungsprotokoll` schreiben lässt, nimmt
  dafür die Systemrolle; das Protokoll von Hand bereinigen geht nur noch als
  Migrationsrolle.
- **Gutscheine und Idempotenz nur fürs eigene Konto (0118):** Ein Hauptkonto
  sieht die Gutscheinzeilen seiner Unterkonten auch in der Datenbank nicht mehr
  (die App zeigte sie nie). Nichts zu tun.
- **„Passwort vergessen“ räumt auf:** Wer sein Passwort per Mail-Link
  zurücksetzt, verliert zusätzlich alle Verknüpfungen, in denen sein Konto
  **Unterkonto** ist (das Hauptkonto sah und änderte seine Sammlung), seine
  offenen Haushaltseinladungen und einen ausstehenden Wechsel der E-Mail-Adresse.
  Die Mail an das Konto nennt, was gelöst wurde. Eigene Unterkonten bleiben. Ein
  so getrennter Haushalt verbindet sich mit einer neuen Einladung wieder. Der
  normale Passwortwechsel im angemeldeten Zustand ändert daran nichts.
- **Kürzere Sitzungen für Verwalter:** Eine Browsersitzung eines Verwalters endet
  nach 30 Minuten ohne Anfrage und spätestens 12 Stunden nach der Anmeldung
  (alle anderen wie bisher 4 Stunden bzw. 7 Tage). Einstellbar in `.env` mit
  `SESSION_ADMIN_IDLE_MINUTES` und `SESSION_ADMIN_MAX_HOURS` (nie länger als
  `SESSION_IDLE_MINUTES`/`SESSION_MAX_HOURS`). Eine offene Seite, die regelmässig
  fragt (etwa **Hintergrundarbeiten**), zählt als Betrieb. Sitzungen von vor dem
  Update beginnen ihre Frist beim ersten Aufruf danach. Die App (Token) ist nicht
  betroffen.
- **Tagesgrenze der Anmeldung:** Nach 50 falschen Passwörtern für ein Konto
  innerhalb von 24 Stunden, gezählt über alle Adressen, geht die Anmeldung mit
  Passwort nur noch zusammen mit dem Code des zweiten Faktors; mit Passkey und
  über „Passwort vergessen“ wie bisher (das Zurücksetzen hebt die Grenze auf).
  Der Inhaber bekommt eine Mail. Bisher konnte jemand von einer Adresse, von der
  sich das Konto schon angemeldet hatte (gemeinsames Netz, Proxy), unbegrenzt
  langsam raten. Nichts zu tun.
- **`/ca.crt` nur noch über HTTPS:** Port 80 leitet jetzt alles um, auch
  `/ca.crt`. Ein Gerät ohne die Wurzel öffnet `https://<BRICK_HOST>/ca.crt`,
  bestätigt die Zertifikatswarnung einmal und lädt die Datei; den Fingerabdruck
  vor dem Installieren vergleichen wie bisher (Abschnitt 14). Die Android-App
  braucht die Datei nicht. **Zu tun:** Caddy neu starten
  (`docker compose up -d caddy`); Anleitungen oder Lesezeichen mit
  `http://…/ca.crt` auf `https://` ändern.
- **Dependabot statt Renovate:** Die Renovate-App war für das Repository nie
  eingeschaltet (seit dem 2. November kein PR, kein Dependency-Dashboard).
  `renovate.json` ist entfernt; `.github/dependabot.yml` pflegt npm (Web-App),
  Gradle (Android-App), die Images in `Dockerfile`, `Dockerfile.caddy` und
  `compose.yaml` sowie die Actions, montags früh, neue npm- und Gradle-Fassungen
  frühestens nach drei Tagen; eine neue PostgreSQL-Hauptversion schlägt es nicht
  vor. **Zu tun (GitHub):** unter *Settings → Code security* „Dependabot version
  updates“ zulassen, falls ausgeschaltet; ist die Renovate-App doch installiert,
  sie für dieses Repository abschalten (sonst kämen PRs doppelt).
- **Bedrohungsmodell:** `docs/SICHERHEIT.md` hält fest, dass Web- und
  Jobs-Prozess beide Rollen halten: Zeilenschutz und Rollenrechte fangen
  Logikfehler, keine Codeausführung im Prozess.

## 64. Runde 26 – Attestation-Kette, Tagesgrenze je Adresse, Host-Filter ohne Basis-URL

- **Attestation:** Den Geräteschlüssel des Schrittschutzes nimmt der Server nur
  noch mit einer Kette an, in der jedes Glied ausser dem Blatt ein CA-Zertifikat
  ist und keines ausser dem Blatt eine KeyDescription trägt. Echte Keystore-Ketten
  erfüllen das. Nichts zu tun.
- **Tagesgrenze der Anmeldung:** Die 50 Fehlversuche je Tag zählen an Adressen,
  von denen sich das Konto in den letzten 30 Tagen angemeldet hat, je Adresse für
  sich, an allen anderen gemeinsam. Ein Fremder sperrt den Inhaber so nicht mehr an
  dessen eigenen Geräten aus. Zähler von vor dem Update gelten als gemeinsame.
  Nichts zu tun.
- **Ohne `APP_BASE_URL` nur IP-Adressen:** Wer bewusst mit
  `APP_BASE_URL_FEHLT_OK=1` startet, bekommt unter einem Namen (etwa
  `http://nas.local:3000`) jetzt 421 `fremder_host`; Loopback und IP-Adressen gehen
  weiter. **Zu tun**, falls die App unter einem Namen erreichbar sein soll:
  `APP_BASE_URL` in `.env` setzen (compose setzt sie aus `BRICK_HOST` ohnehin).
- **Systemrolle:** Der Web-Prozess behält die Zugangsdaten der Systemrolle; warum,
  steht in `docs/SICHERHEIT.md` („Was der Zeilenschutz nicht leistet“). Seit Runde 27
  (Abschnitt 65) hat er eine eigene, engere Systemrolle.

<a id="systemrolle-web"></a>

## 65. Runde 27 – Eigene Systemrolle für den Web-Prozess (Migration 0119)

- **Was sich ändert:** Der Dienst `app` verbindet sich für Anmeldung und Verwaltung
  nicht mehr als `brickinventory_system`, sondern als **`brickinventory_system_web`**.
  Auch sie hebt den Zeilenschutz auf, erreicht aber nur Zugangs- und
  Verwaltungstabellen, Kontoeinstellungen (`user_settings`), die Auftragstabelle und
  Tabellen ohne Kontobezug (Katalog, Preis- und Bildspeicher). Gutscheine, Sammlung,
  Kaufpreise, Papierkorb, Teilezusammenfassungen und die Kopien vor Migrationen
  erreicht nur noch der Dienst `jobs`. Die Liste steht in Migration 0119 und in
  `docs/SICHERHEIT.md`.
- **Umschlüsselung nur noch in `jobs`:** Die Umstellung des Altbestands auf v2 und der
  Schlüsselwechsel mit `DATA_KEY_ALT_FILE` laufen nur noch im Dienst `jobs`. Fehlt die
  Marke der Umstellung (etwa nach dem Zurückspielen einer alten Sicherung), wartet
  `app` beim Start, bis `jobs` sie gesetzt hat (Meldung „warte, bis der Dienst jobs …“).
- **Teilezusammenfassung:** Ändert sich eine BrickLink-Zuordnung, zieht jetzt ein
  Auftrag `katalog_nachzug` die Zusammenfassungen aller Konten nach (bisher die Anfrage
  selbst). Bis er gelaufen ist (Sekunden), zeigt die Teileliste noch die alte Nummer.
- **Preisprobe der Verwaltung** liest nur noch den eigenen Bestand des Verwalters, wie
  die Oberfläche ihn schon bisher abfragte.
- **Docker – zu tun:** nur der übliche Update-Weg. `sh scripts/check-image.sh` legt
  `./geheimnisse/db_system_web_password` an, wenn sie fehlt; `docker compose up -d`
  lässt `db-rolle` die Rolle anlegen und `migration` ihr die Rechte geben. Wer selbst
  baut (`up -d --build`), ruft vorher einmal `sh scripts/setup-secrets.sh`.
  Ohne die Datei bricht `docker compose up` mit „… db_system_web_password“ ab. Wer in
  einer eigenen `compose.override.yaml` für `app` `PGSYSTEM_USER` setzt, stellt dort
  auf `brickinventory_system_web` und `/run/secrets/db_system_web_password` um.
- **Ohne Docker, Web und Jobs getrennt:** vor dem Update `postgres/app-role.sh` mit
  `DB_SYSTEM_WEB_PASSWORD` ausführen (die Migration findet die Rolle nur, wenn es sie
  schon gibt), danach im Web-Prozess `PGSYSTEM_USER=brickinventory_system_web` und ihr
  Passwort. Wurde die Rolle erst nach 0119 angelegt: die Migration als Migrationsrolle
  erneut einspielen (`psql -f db/migrations/0119-systemrolle-web.sql`), sie ist
  wiederholbar. **Mit `ROLLE=beides`:** nichts zu tun; wer will, setzt zusätzlich
  `PGSYSTEM_WEB_USER`/`PGSYSTEM_WEB_PASSWORD`, dann laufen die Anfragen über die
  Web-Systemrolle.
- **Zeilenschutz und eingeschleustes SQL:** `docs/SICHERHEIT.md` versprach, die
  Zeilenregeln fingen eine eingeschleuste Abfrage über die Laufzeitrolle ab. Das stimmt
  nicht, `app.konto` kann jede Rolle umsetzen; der Text ist berichtigt.

## 66. Runde 28 – Pfade mit Schrägstrich am Ende, Stichtag der Geräteschlüssel, Sichten (Migration 0120)

- **API-Pfade mit `/` am Ende** (`/api/v1/sets/`) antworten jetzt 404. Weder Webapp
  noch App rufen solche Pfade; ein eigenes Skript, das es tut, lässt den Schrägstrich weg.
- **`GERAETESCHLUESSEL_ALT_BIS`** darf nicht mehr nach dem Stichtag 2027-02-01 liegen. Ein
  späteres Datum verweigert den Start („… liegt nach 2027-02-01“); dann die Variable
  entfernen oder ein früheres Datum setzen.
- **Migration 0120:** Sichten lesen mit den Rechten der abfragenden Rolle
  (`security_invoker`), die Web-Systemrolle nur noch `set_parts_catalog` und
  `set_minifigs_catalog`. Docker: nichts zu tun. Wer 0119 von Hand erneut einspielt
  (Abschnitt 65, Rolle erst danach angelegt), spielt danach auch
  `db/migrations/0120-sichten-mit-rechten-der-abfragenden.sql` ein; sie ist wiederholbar.

## 67. Runde 29 – Verwalteraktionen angekündigt, Zeilenschutz für Konten, alte Wiederherstellungscodes, Freigabelink (Migrationen 0121–0123)

- **Verwalter gegen Verwalter nur noch angekündigt (0123):** Deaktivieren, Rolle
  entziehen und Löschen eines anderen Verwalters (oder eines, der die Rolle in den
  letzten 24 Stunden verlor) gelten wie schon Passwort und zweiter Faktor erst nach
  24 Stunden. Das Ziel und alle Verwalter bekommen eine Mail; das Ziel kann abbrechen,
  indem es sich anmeldet (Passwort, Passkey oder QR-Kopplung der App) oder den Link
  „Änderung abbrechen“ aus seiner Mail öffnet – auch deaktiviert und ohne Anmeldung.
  Die Kontenliste der Verwaltung zeigt angekündigte Änderungen mit Zeitpunkt. Ausgeführt
  wird im stündlichen Aufräumlauf. Eine fällige Passwort- oder Faktor-Übernahme entfällt,
  wenn das Ziel seit der Ankündigung deaktiviert wurde. Gegen Konten ohne Verwalterrolle
  wirkt alles wie bisher sofort.
  **Folge für den Betrieb:** Einen kompromittierten Verwalter wird man nicht mehr
  sofort los; er kann jede Ankündigung durch Anmelden abbrechen. Dann: das Konto direkt
  in der Datenbank deaktivieren (als Migrationsrolle
  `UPDATE users SET is_active = false WHERE username = '…'`) und den Server neu starten.
  Der Link braucht `APP_BASE_URL`; ohne sie nennt die Mail nur die Anmeldung.
- **Zeilenschutz für `users` und `account_links` (0121):** Die Laufzeitrolle sieht nur
  noch das eigene Konto, die direkt verknüpften Haushaltskonten und getrennte
  Unterkonten, und nur Verknüpfungen mit dem eigenen Konto. E-Mail-Adresse,
  Bestätigungs- und Rücksetz-Token liest nur noch die Systemrolle. Docker: nichts zu tun;
  `db-rolle` (`postgres/app-role.sh`) setzt die Spaltenrechte bei jedem Start.
  **Ohne Docker:** nach dem Update `postgres/app-role.sh` einmal laufen lassen. Eigene
  Auswertungen, die als Laufzeitrolle Konten oder Adressen lesen, nehmen die Leserolle
  (pgweb) oder die Systemrolle.
- **Alte Wiederherstellungscodes laufen ab (0122):** Codes von vor dem 01.11.2026 (zehn
  Zeichen) gelten noch **90 Tage ab diesem Update**. Wer sich mit einem anmeldet, bekommt
  eine Mail mit der Frist; unter Menü → Konto → Zweiter Faktor steht ein Hinweis, solange
  offene Codes alter Art sein könnten. Bitte die Nutzer bitten, dort „Neue
  Wiederherstellungscodes“ zu erzeugen. Danach gelten alte Codes nicht mehr; wer weder
  Telefon noch neue Codes hat, braucht den Notausgang des Verwalters.
- **Tagesgrenze: Freigabelink statt Sperre:** Nach 50 Fehlversuchen in 24 Stunden bekommt
  ein Konto ohne zweiten Faktor bei einer gesperrten Anmeldung von einem neuen Ort eine
  Mail „Anmeldung freigeben“ (höchstens eine je Adresse und Stunde, zehn am Tag). Der Link
  gilt 24 Stunden und einmal und schaltet nur die Adresse frei, von der die gesperrte
  Anmeldung kam. Braucht Mailserver und `APP_BASE_URL`.
- **Mehrere Web-Prozesse:** Beendete Sitzungen gelten in allen Prozessen sofort nicht mehr
  (NOTIFY auf `sitzung_version`, wie beim Token-Widerruf), nicht erst nach fünf Sekunden.
  Ein Lesefehler der Datenbank bei der Sitzungsprüfung antwortet jetzt 503 statt 500.
- **Verschlüsselung:** AES-GCM nimmt nur noch den vollen 16-Byte-Tag an. Werte, die der
  Server selbst geschrieben hat, haben ihn immer; nichts zu tun.
- **API:** `PUT /auth/users/:id/admin`, `PUT …/aktiv` und `DELETE /auth/users/:id`
  antworten bei Verwalterkonten mit `wirksam_ab`; `GET /auth/users` liefert je Konto
  `angekuendigt`, `GET /auth/zweiter-faktor` `alte_codes_bis`. Neu und ohne Anmeldung:
  `POST /auth/uebernahme-abbrechen` und `POST /auth/anmeldung-freigeben` (je `{ token }`).
  `POST /auth/register` liefert `message` und `console_mode` (immer `false`) jetzt immer.
- **Protokoll des ersten Starts:** Die Zeile heisst „✅ Erstes Administratorkonto
  erstellt“ statt „Standard-Admin erstellt“. Wer im Protokoll danach sucht, nimmt
  `docker compose logs migration | grep "Erstes Administratorkonto"`.

## 68. Runde 30, Phase 1 – Schema und Vertrag auf Englisch (Migration 0124)

Erste Stufe der Umstellung des Quelltexts auf Englisch (CLAUDE.md): Tabellen- und
Spaltennamen des Schemas, die bisher Deutsch waren, heissen jetzt Englisch; ebenso die
Feldnamen im API-Vertrag (`src/contract/*.ts`), soweit sie nach aussen sichtbar sind.
Funktions-, Trigger- und Policy-Namen sowie die GUC-Einstellung `app.konto` bleiben
vorerst Deutsch – das ist eine bewusste, kleinere Folgestufe, keine Lücke dieser Migration.
Enum-Werte in CHECK-Constraints (z. B. `'passwort'`, `'teil'`, `'figur'`) sind gespeicherte
Daten, keine Bezeichner, und bleiben unverändert.

- **Migration 0124** benennt Tabellen und Spalten um (`db/migrations/0124-schema-englisch-phase1.sql`,
  wiederholbar nur als Ganzes – ein Abbruch mittendrin lässt die Transaktion zurückrollen).
  Umbenannte Tabellen: `api_aufrufe→api_calls`, `api_takt→api_cadence`,
  `api_tokens_verbraucht→api_tokens_consumed`, `auftraege→jobs`, `auftrag_exklusiv→job_exclusive_locks`,
  `auftrag_pausen→job_pauses`, `auftrags_arten→job_types`, `bl_zuordnung→bl_mapping`,
  `bl_zuordnung_eigen→bl_mapping_custom`, `figur_eigen→minifig_custom`,
  `geraete_nonces→device_nonces`, `geraete_schluessel→device_keys`,
  `gutschein_guthaben_schranke→voucher_balance_throttle`, `idempotenz→idempotency`,
  `import_stand→import_status`, `laufzustand→run_state`, `papierkorb→trash`,
  `parts_katalog_offen→parts_catalog_pending`, `schritt_challenges→step_up_challenges`,
  `schritt_freigaben→step_up_approvals`, `set_figuren→set_minifigs`, `set_teile→set_parts`,
  `teil_eigen→part_custom`, `teil_farbe_eigen→part_color_custom`,
  `verwalter_uebernahmen→admin_takeovers`, `verwaltungsprotokoll→admin_log`,
  `wechselkurse→exchange_rates`, `zweiter_faktor→second_factor`,
  `zweiter_faktor_codes→second_factor_codes`. Dazu deutsche Spalten auf schon englisch
  benannten Tabellen, u. a. `users.sitzungs_version→session_version`,
  `users.registrierung_offen→registration_pending`,
  `users.email_neu*→new_email*`, `price_alerts.richtung/schwelle/ausgeloest/zuletzt_am/zuletzt_preis
  → direction/threshold/triggered/last_triggered_at/last_price`,
  `qr_login_tokens.*`, `api_tokens.*`, `rate_limit_attempts.laufend*→ongoing*`,
  `vouchers.guthaben_geprueft_am→balance_checked_at`, `rb_sets.herkunft→source`,
  `webauthn_challenges.zweck→purpose`, sowie `tag→day` auf den Erfassungstabellen
  (`minifig_acquisitions`, `part_acquisitions`, `set_acquisitions`). `schema_migrations`
  (inkl. `pruefsumme`) bleibt unverändert: reine Infrastruktur der Migrations-Maschinerie,
  nicht Teil des Anwendungsschemas – eine spätere Phase kann sie mitnehmen.
  **Docker:** Die Migration läuft wie jede andere beim nächsten Start der Migrationsrolle;
  nichts von Hand zu tun. **Eigene Auswertungen oder Skripte**, die diese Tabellen- oder
  Spaltennamen direkt ansprechen (SQL, pgweb-Abfragen, Backups mit `COPY`), müssen auf die
  neuen Namen umgestellt werden; `postgres/app-role.sh` (Leserolle-Allowlist) ist bereits
  angepasst.
- **API-Felder geändert** (Vertrag, `src/contract/*.ts`, nach Regenerierung von
  `docs/openapi.json`, `frontend-types/contract.d.ts` und `Vertrag.kt`): Preisalarme
  (`GET/PUT .../alert`, `GET /alerts`, `GET /alerts/pending`) liefern/erwarten jetzt
  `direction`, `threshold`, `triggered`, `last_triggered_at`, `last_price` statt
  `richtung`, `schwelle`, `ausgeloest`, `zuletzt_am`, `zuletzt_preis` (ebenso im CSV-Export/-Import
  der Preisalarme; der Import liest zur Übergangszeit weiter die alten deutschen
  Spaltenüberschriften). Papierkorb (`GET /papierkorb`, `POST .../wiederherstellen`) liefert
  `type`, `number`, `color_id`, `label`, `deleted_at` statt `art`, `nummer`, `farbe_id`,
  `bezeichnung`, `geloescht_am`. Die Admin-Übersicht der Hintergrundaufträge
  (`GET /admin/auftraege`) liefert `type`, `attempts`, `max_attempts`, `due_at`,
  `deadline_at`, `started_at`, `progress`, `error_message`, `waiting` statt `art`,
  `versuche`, `max_versuche`, `faellig_ab`, `frist_bis`, `gestartet`, `fortschritt`,
  `fehler`, `wartet` (ebenso `AuftragPause`/`AuftragZaehler`); `GET /auth/profile` liefert
  `new_email` statt `email_neu`. Die Route **`art` als Pfadsegment**
  (`/admin/auftraege/art/:art/...`) und das zugehörige Antwortfeld `art` bleiben vorerst
  unverändert – ein URL-Pfad ist ein grösserer Vertragsbruch und bleibt einer späteren
  Stufe vorbehalten. **Folge für eigene Integrationen:** Wer diese Endpunkte direkt
  anspricht (nicht über die mitgelieferte Oberfläche oder die Android-App, die beide
  mit diesem Update mitgehen), muss die Feldnamen anpassen.
- **Was diese Phase bewusst nicht anfasst:** `db/rows.ts`, `src/contract/*.ts` und die
  übrigen Verzeichnisse mit deutschen Datei- und Verzeichnisnamen (`src/jobQueue/`,
  `src/finances/`, `src/catalog/`, `src/account/`, `src/verwaltung/`, `src/inventory/`, …) bleiben
  in dieser Phase unbenannt; das ist Phase 2 (Web-Server) vorbehalten. Android-seitig ist nur
  `Vertrag.kt` (per Generator) auf die neuen Feldnamen gebracht; die übrigen Kotlin-Quellen,
  die diese Felder lesen (u. a. `AlarmRepository*`, `Preisalarmeingabe.kt`,
  `MerklisteViewModel.kt`), und `shared/app-schnittstelle.json` sind **nicht** mitgezogen –
  das ist ausdrücklich Aufgabe der Android-Phase (4/5) dieses Plans, mit Gradle-Build und
  echter Kompilierprüfung, die hier nicht zur Verfügung stand.

## 69. Sicherheit – Sitzungs-IDs gehasht, Tokens mit festem Ende, Verwalterübernahme für alle Konten (Migrationen 0125–0126)

- **Sitzungs-IDs** stehen in `user_sessions` nur noch als SHA-256. Migration 0125 hasht
  die bestehenden Zeilen; niemand wird abgemeldet.
- **Kein Gerätezugang ohne Ende.** Jeder Token bekommt ein festes Ende ab der Anmeldung,
  `TOKEN_MAX_DAYS` (Vorgabe `90`, `1` bis `365`); der Tausch erbt es, danach meldet sich die
  App neu an. „Unbegrenzt“ und Wahlen über der Grenze beim QR-Code ergeben die Grenze.
  Migration 0126 gibt bestehenden Tokens ohne festes Ende eines in 90 Tagen ab dem Update;
  der Aufräumlauf begrenzt Zeilen, die noch ohne Ende kommen, auf `TOKEN_MAX_DAYS`.
- **Passwort und zweiter Faktor eines anderen Kontos** setzt ein Verwalter jetzt bei
  *jedem* Konto erst nach 24 Stunden, mit Mail und Abbruchlink an das Konto (bisher nur bei
  Verwalterkonten). Wer sein Passwort vergessen hat, wartet also einen Tag oder nutzt
  „Passwort vergessen“ per Mail.
- **Caddy:** Alle Anmeldewege ohne Sitzung (auch Abmelden, E-Mail bestätigen, das Nein
  der App beim QR-Code, Abbruch- und Freigabelink) haben die Rumpfgrenze von 16 KB.
  Wer ein eigenes Caddyfile pflegt, übernimmt den Block `(anmeldung)`.

## 70. Runde 30, Phase 2 – Server-Code, Skripte, Umgebungsvariablen und Datenbanknamen auf Englisch (Migration 0127)

- **Umgebungsvariablen** heissen englisch. Die alten Namen gelten weiter; beim Start
  steht je alter Variable eine Warnung im Log (`Variable umbenannt: …`). Ist der neue
  Name gesetzt, gewinnt er. Umbenannt sind:
  `ROLLE`→`ROLE` (Wert `beides`→`both`, `beides` wird weiter angenommen),
  `PROXY_NETZ_BESTAETIGT`→`PROXY_NETWORK_CONFIRMED`, `APP_BASE_URL_FEHLT_OK`→`APP_BASE_URL_MISSING_OK`,
  `ERFASSUNG_ZEITZONE`→`ACQUISITION_TIME_ZONE`, `UPLOAD_KONTINGENT_MB`→`UPLOAD_QUOTA_MB`,
  `UPLOAD_GESAMT_MB`→`UPLOAD_TOTAL_MB`, `MAIL_KONSOLE_MIT_TOKEN`→`MAIL_CONSOLE_WITH_TOKEN`,
  `BILD_CACHE_MAX_MB`→`IMAGE_CACHE_MAX_MB`, `BILD_ABRUFE_JE_MINUTE`→`IMAGE_FETCHES_PER_MINUTE`,
  `CSV_ZEILE_FRIST_MS`→`CSV_ROW_DEADLINE_MS`, `AUFTRAG_PARALLEL`→`JOB_PARALLEL`,
  `BCRYPT_ARBEITER`→`BCRYPT_WORKERS`, `AUFTRAG_FRIST_SEK`→`JOB_DEADLINE_SEC`,
  `CA_ZERTIFIKAT`→`CA_CERTIFICATE`, `VERTRAG_PRUEFEN`→`CHECK_CONTRACT`,
  `PASSKEY_ANDROID_ZERTIFIKATE`→`PASSKEY_ANDROID_CERTIFICATES`,
  `PASSKEY_ANDROID_PAKET`→`PASSKEY_ANDROID_PACKAGE`, `DB_SUPERUSER_ERLAUBT`→`DB_SUPERUSER_ALLOWED`,
  `ATTESTATION_WURZELN`→`ATTESTATION_ROOTS`, `GERAETESCHLUESSEL_ALT_BIS`→`DEVICE_KEY_OLD_UNTIL`,
  `ATTESTATION_WIDERRUF_TAGE`→`ATTESTATION_REVOCATION_DAYS`,
  `ATTESTATION_PATCH_MINDESTENS`→`ATTESTATION_PATCH_MINIMUM`. Am besten die `.env` gleich
  umstellen (Vorlage: `.env.example`).
- **Skripte:** `schluessel-anlegen.sh`→`create-keys.sh`, `daten-rechte.sh`→`data-permissions.sh`,
  `postgres/app-rolle.sh`→`postgres/app-role.sh`, in `scripts/`:
  `geheimnisse-einrichten.sh`→`setup-secrets.sh`, `ca-einrichten.sh`→`setup-ca.sh`,
  `rollen-trennen.sh`→`separate-roles.sh`, `datenschluessel-wechseln.sh`→`rotate-data-key.sh`,
  `archiv-pruefen.sh`→`check-archive.sh`, `image-pruefen.sh`→`check-image.sh`. Wer sie aus
  eigenen Cronjobs oder Anleitungen aufruft, zieht die Namen nach. Die Dienstnamen in
  `docker-compose.yml` bleiben.
- **npm-Skripte** (nur Entwicklung und CI): `format:pruefen`→`format:check`,
  `format:alles`→`format:all`, `abdeckung`→`coverage`, `test:seriell`→`test:serial`,
  `schema:stand`→`schema:snapshot`, `schema:zeilen`→`schema:rows`,
  `vertrag:openapi|frontend|kotlin`→`contract:openapi|frontend|kotlin`.
- **Migration 0127** benennt Constraints, Indizes, Trigger, Policies und Funktionen der
  Datenbank englisch (z. B. `zeilenschutz_konto()`→`row_security_account()`,
  `set_nummer_mit_version()`→`set_number_with_version()`). Eigene SQL-Abfragen oder
  Auswertungen, die diese Namen nennen, ziehen nach; die Liste steht in der Migration.
  Gespeicherte Werte (Auftragsstatus, Auftragsarten) bleiben, sie gehören zu API v1.
- **Sitzungsvariable `app.konto` heisst `app.account`.** Der Zeilenschutz liest nur noch
  `app.account`. Ein Prozess mit dem alten Code sieht nach der Migration keine Zeilen mehr
  (er schliesst, statt zu öffnen) – Web- und Job-Prozess deshalb zusammen mit dem Update
  neu starten, wie bei jedem Update mit Migration.

<a id="mehrere-web-prozesse"></a>

## 71. Mehrere Web-Prozesse je Datenbank, Metriken (Migration 0135)

- Anfragebudget je Konto und PDF-Tickets liegen jetzt in PostgreSQL (`api_budget`,
  `pdf_tickets`, beide mit Zeilenschutz). Die Sperre „genau ein Web-Prozess“ aus
  Abschnitt 56 ist entfernt: Zwei oder mehr `app`-Prozesse (etwa
  `docker compose up --scale app=2` hinter einem Lastverteiler) teilen Budget und
  Tickets. Die Meldung „Ein zweiter Web-Prozess … läuft schon“ gibt es nicht mehr.
- Was weiter je Prozess zählt, ist Absicht: Die Kontoschranke (gleichzeitige Uploads und
  Ströme) schützt den Speicher des einzelnen Prozesses, die CSP-Berichtsdrossel dessen
  Protokoll. Token-, Sitzungsversions- und Haushaltszwischenspeicher werden über
  `LISTEN/NOTIFY` in allen Prozessen geleert.
- **Metriken** im Prometheus-Format unter `/metrics` (HTTP, Aufträge, Pools, Abrufe nach
  draussen; README.md, „Metriken und Protokoll“). Caddy gibt den Pfad nicht nach aussen.
  Wer ihn aus dem Docker-Netz abfragen will, setzt `METRICS_TOKEN` in `.env`; für den
  `jobs`-Dienst zusätzlich `METRICS_PORT`. Ohne beides ändert sich nichts.
- **Fehlerantworten** tragen neu `request_id` (gleich dem Kopf `X-Request-Id`); App und
  Oberfläche lesen weiter nur `code`.
- Nichts von Hand zu tun; `docker compose up -d` spielt die Migration ein.

## 72. API v2 auf Englisch, /api/v1 als Alias bis 30.06.2027 (Migration 0136)

> **Überholt durch Abschnitt 78:** Der Bild-Proxy liegt unter `/api/v2/img-proxy`; die
> v1-Adresse trägt jetzt den Deprecation-Kopf.
>
> **Überholt durch Abschnitt 79:** `/api/v1` und die alten Bild-Proxy-Adressen sind entfernt.

- **Neue Adresse `/api/v2`:** Felder, Enum-Werte, Pfade und Fehlercodes sind englisch
  (`/admin/auftraege/:id/abbrechen` → `/admin/job-queue/:id/cancel`,
  `/catalog/year-verteilung` → `/catalog/year-distribution`, `code: "nicht_gefunden"` →
  `"not_found"`). Der Vertrag steht in `docs/openapi-v2.json`; die Weboberfläche spricht nur
  noch v2.
- **`/api/v1` bleibt** unverändert erreichbar: Der Server übersetzt Anfragen (Felder, Abfrage-
  und Pfadwerte) nach v2 und Antworten, Ereignisse und Fehler zurück. `docs/openapi.json` und
  `shared/app-schnittstelle.json` beschreiben weiter v1 und sind byte-gleich geblieben. Jede
  v1-Antwort trägt `Deprecation: true`, `Sunset: Wed, 30 Jun 2027 00:00:00 GMT` und
  `Link: </api/v2/…>; rel="successor-version"`. Nach dem 30.06.2027 fällt v1 weg; eigene
  Skripte, Überwachung (`/api/v1/health/…`) und Reverse-Proxy-Regeln bis dahin auf v2
  umstellen. Die Android-App läuft vorerst weiter über v1.
- **Bilder:** `/api/v1/img-proxy` bleibt die Adresse des Bild-Proxys (gespeicherte
  Bildadressen zeigen dorthin); sie wird nicht übersetzt und trägt keinen Deprecation-Kopf.
- **Migration 0136** schreibt die gespeicherten Werte englisch: Auftragsstatus (`offen` →
  `pending`, `laeuft` → `running`, `erledigt` → `done`, `fehler` → `error`, `abgebrochen` →
  `cancelled`), Auftragsarten (`preise` → `prices`, `preise_nachladen` → `price_refresh`,
  `bildbedarf` → `image_demand` …, auch in `job_pauses`, `job_exclusive_locks` und den
  Schlüsseln `plan:…`), die Schlüssel in `jobs.payload/progress/result` und die Schritte der
  Gerätefreigabe (`gutschein` → `voucher`, `verwaltung` → `admin`, `zweiter_faktor` →
  `second_factor`). Die Tabellen sind während der Migration gesperrt; ein laufender Auftrag
  heisst danach `running` mit demselben Halter und läuft weiter. Ein noch alter Prozess
  schreibt deutsche Werte und wird von den neuen Prüfungen abgewiesen — `web` und `jobs`
  deshalb zusammen aktualisieren (`docker compose up -d`).
- **Eigene Werkzeuge**, die `jobs` direkt lesen (SQL-Abfragen auf `status = 'offen'`),
  auf die neuen Werte umstellen.
- Sonst nichts von Hand zu tun.

## 73. API v2: restliche Werte englisch, `routes/api` (Migration 0137)

- **Unter `/api/v2` englisch**, unter `/api/v1` unverändert (übersetzt): Kachelquelle
  (`markt`/`kauf` → `market`/`purchase`), Alarmrichtung (`unter`/`ueber` → `below`/`above`),
  QR-Kopplung (`offen`, `wartet` … → `open`, `waiting`, `confirmed`, `collected`, `rejected`,
  `expired`), Teilereihenfolge (`farbe`/`menge` → `color`/`quantity`), angekündigte
  Verwalteraktionen (`passwort` … → `password`, `second_factor`, `deactivate`, `revoke_role`,
  `delete`), Nachtrag (`pending`/`done`), Rebrickable-Abbruch (`quota`, `no_key`, `failure`),
  Proxy-Hinweis (`docker_network`, `single_address`), Teilcodes des Auftragsmonitors,
  Sortierung `kauf_*` → `purchase_*`, Passkey-Zweck (`register`, `login`, `second_factor`),
  Aktionen des Verwalterprotokolls (`konto_angelegt` → `account_created` …) und der
  Einstellungsschlüssel `gutschein_land` → `voucher_country`. Merkliste-XML: Fehlerzahl
  `failed`, Korrekturfeld `purchase_price`, Fortschritt `done` mit Phase `write`. Das letzte
  Ereignis eines Stroms nach Zugangsende heisst unter v2 `access_ended`.
- **Migration 0137** schreibt die gespeicherten Werte um (`admin_takeovers.type`,
  `price_alerts.direction`, `webauthn_challenges.purpose`, `admin_log.action`,
  `global_settings` und `kaufpreis` in wartenden Merkliste-Importen). Die Tabellen sind
  dabei gesperrt; danach weisen die Prüfungen deutsche Werte ab — `web` und `jobs` zusammen
  aktualisieren. Ältere Datensicherungen mit `gutschein_land` lassen sich weiter einlesen.
- **Lesezeichen** der Sammlung mit `sortierung=kauf_desc` fallen auf die Standardsortierung
  zurück.
- Sonst nichts von Hand zu tun.

## 74. Android-App spricht API v2

> **Überholt durch Abschnitt 78:** Der Bild-Proxy liegt unter `/api/v2/img-proxy`; die
> v1-Adresse trägt jetzt den Deprecation-Kopf.
>
> **Überholt durch Abschnitt 79:** `/api/v1` und die alten Bild-Proxy-Adressen sind entfernt.

- **Die App ruft `/api/v2`** mit den englischen Feldern, Werten und Fehlercodes; nur der
  Bild-Proxy bleibt `/api/v1/img-proxy` (gespeicherte Bildadressen zeigen dorthin). Ältere
  App-Versionen laufen über den v1-Alias weiter bis zum Sunset am 30.06.2027 — deshalb
  bleiben `docs/openapi.json` und der Alias unverändert.
- **Wartende Änderungen** (Ausgang der App ohne Netz) gehen nach dem Update über v2 hinaus:
  Der Ausgang speichert Fachwerte in seiner eingefrorenen Form 1, die Anfrage entsteht erst
  beim Senden. Nichts von Hand zu tun.
- **`shared/app-schnittstelle.json` heisst jetzt `shared/app-interface.json`** und hat
  englische Schlüssel (`routes`, `method`, `path`, `query`, `body_fields`, `without_token`,
  `response_fields`, `models`). Eigene Werkzeuge, die die Datei lesen, entsprechend anpassen.
- Die erzeugten Kotlin-Typen stehen in `core-contract/…/contract/Contract.kt` (aus
  `docs/openapi-v2.json`, `npm run contract:kotlin`); `Vertrag.kt` und die Brücken
  `ContractNames.kt` sind entfernt.

## 75. Gutscheine löschen mit „Rückgängig“ (Migration 0138)

- **Ein gelöschter Gutschein bleibt 7 Tage wiederherstellbar.** `DELETE /api/v2/vouchers/:id`
  (weiter mit Passwort und Code) markiert die Karte nur (`vouchers.deleted_at`); Liste, Export,
  PDF und Klartext sehen sie nicht mehr. Neu ist `POST /api/v2/vouchers/:id/restore` (ohne
  Passwort, nur das eigene Konto); Weboberfläche und App bieten dafür „Rückgängig“ an.
- **Endgültig weg** sind Zeile und PDF erst durch die stündliche Bereinigung („gelöschte
  Gutscheine“), wenn die 7 Tage um sind. Ein gelöschtes Konto nimmt seine Gutscheine wie
  bisher sofort mit.
- **Dieselbe Nummer erneut erfassen** geht auch während der Frist; das Wiederherstellen der
  alten Karte antwortet dann mit `voucher_exists` (409).
- Nichts von Hand zu tun; `docker compose up -d` spielt die Migration ein.

## 76. Keine erneute Passwortabfrage im angemeldeten Bereich

- **Wer angemeldet ist, darf alles** (Entscheid des Inhabers): Passwort und E-Mail
  ändern, zweiten Faktor ein- und ausschalten, neue Wiederherstellungscodes, Passkeys,
  App-Tokens und QR-Codes anlegen oder widerrufen, „andere beenden“, Konto löschen,
  alle Verwalterrouten unter `/auth/users`, globale Einstellungen samt SMTP-Test,
  Papierkorb, `DELETE /inventory`, Haushalt beitreten und Gutscheine (Klartext, PDF,
  Export, Löschen) laufen ohne Passwort und ohne Code. Antworten mit
  `current_password_required`, `current_password_wrong`, `second_factor_required`
  oder `second_factor_wrong` kommen nur noch von der Anmeldung.
- **Ältere Apps** dürfen `password`, `admin_password`, `password_current`, `current`,
  `code`, `factor_code` und `passkey` weiter mitsenden; der Server übergeht sie.
  `change-password` braucht `current` nicht mehr.
- **Unverändert:** Anmeldung mit Passwort, TOTP oder Passkey, die Bremsen dafür,
  „Passwort vergessen“, die QR-Kopplung mit Gerätecode und der Schrittschutz der App
  (`step_approval_required`).
- Im Vertrag (`docs/openapi*.json`) fällt `x-confirmation`/`x-bestaetigung` weg;
  diese Routen sind für `Idempotency-Key` jetzt wiederholbar, ausser sie sind geheim.
- Nichts von Hand zu tun.

## 77. „Das war ich nicht“ beim Wechsel der E-Mail-Adresse (Migration 0140)

- Die Mail an die alte Adresse trägt einen Einmal-Link (`/email-nicht-ich`, 7 Tage). Er
  verwirft die beantragte Adresse oder setzt die alte zurück, falls die neue schon
  bestätigt war, und beendet alle Sitzungen und App-Zugänge
  (`POST /api/v2/auth/email-not-me`, ohne Anmeldung).
- Die neuen Spalten `users.email_revert_*` liest wie die übrigen Mail-Tokens nur die
  Systemrolle.
- Caddy führt den Pfad unter `@anmeldung`; wer eine eigene Caddyfile pflegt, ergänzt
  `/api/v1/auth/email-not-me` und `/api/v2/auth/email-not-me` dort.
- Sonst nichts von Hand zu tun; `docker compose up -d` spielt die Migration ein.

## 78. Passkeys mit Benutzerprüfung, Bild-Proxy unter v2, v1-Aufrufe sichtbar (Migrationen 0141, 0142)

> **Überholt durch Abschnitt 79:** Die alten Bild-Proxy-Adressen und die Zählung der
> v1-Aufrufe sind entfernt.

- **Passkeys verlangen immer eine Benutzerprüfung** (PIN, Fingerabdruck, Displaysperre):
  beim Registrieren, bei der Anmeldung ohne Passwort und als zweiter Faktor. Ein
  Sicherheitsschlüssel ohne PIN lässt sich nicht mehr registrieren und gilt auch als zweiter
  Faktor nicht mehr; wer so einen nutzt, richtet am Schlüssel eine PIN ein oder meldet sich
  mit dem Code-Generator an. Passkeys auf Telefonen und in Passwortmanagern prüfen ohnehin.
- **Bild-Proxy unter `/api/v2/img-proxy`.** Migration 0141 schreibt gespeicherte
  Bildadressen (`/api/v1/img-proxy?…`, `/api/img-proxy?…`) auf die neue Form um. Die beiden
  alten Adressen bleiben bedient, weil installierte App-Fassungen sie selbst bauen; sie tragen
  jetzt wie jede v1-Antwort `Deprecation`, `Sunset` und `Link: </api/v2/img-proxy>`. Die
  neue App-Fassung ruft nur noch v2 auf — Server zuerst aktualisieren, dann die App.
- **„v1-Aufrufe der letzten 30 Tage“** unter Hintergrundarbeiten zeigt je Adresse und
  Geräteart, was noch die alte Schnittstelle nutzt. Gezählt wird ohne Konto, Adresse oder
  Gerätekennung (Tabelle `api_v1_calls`, Migration 0142, nach 90 Tagen gelöscht). Steht dort
  „Keine“, kann `/api/v1` gefahrlos wegfallen.
- **Betriebsskripte melden sich auf Englisch** (`scripts/backup.sh`, `restore.sh`,
  `check-image.sh`, `setup-secrets.sh`, `setup-ca.sh`, `rotate-data-key.sh`,
  `separate-roles.sh`). Umgebungsvariablen und Dateinamen bleiben gleich. Neue
  Schreibweisen, die alten gelten weiter: `--check` statt `--pruefen`
  (`remove-rationales.js`, `row-types.js`, `contract-kotlin-dtos.js`,
  `Android-App/tools/contract/app-interface.js`), `rotate-data-key.sh start|finish` statt
  `beginnen|abschliessen`, die Rückfrage von `restore.sh` nimmt `yes` (und weiter `ja`).
  Wer die Ausgabe der Skripte mit eigenen Werkzeugen auswertet, passt die Muster an.
- Sonst nichts von Hand zu tun; `docker compose up -d` spielt die Migrationen ein.

## 79. API v1 entfernt; Server und App nur zusammen aktualisieren (Migration 0143)

- **`/api/v1` gibt es nicht mehr**, ohne Übergangsfrist: Jede Adresse darunter antwortet 404
  (`code: "not_found"`) wie jede unbekannte API-Adresse. Es bleibt nur `/api/v2`. Auch die
  alten Bild-Proxy-Adressen `/api/v1/img-proxy` und `/api/img-proxy` sind weg; Migration 0141
  hat die gespeicherten Bildadressen schon auf `/api/v2/img-proxy` umgeschrieben.
- **Server und App immer zusammen aktualisieren.** Eine App-Fassung vor Abschnitt 74 (spricht
  v1) oder vor Abschnitt 78 (baut den Bild-Proxy unter v1) findet nach dem Update ihre
  Adressen nicht mehr. Zuerst den Server, dann gleich die App aus demselben Stand installieren.
- **Kein `Deprecation`-, `Sunset`- und `Link: …; rel="successor-version"`-Kopf** mehr; der
  Abschnitt „v1-Aufrufe der letzten 30 Tage“ unter Hintergrundarbeiten und das Feld
  `v1_calls` in `GET /api/v2/admin/jobs` sind entfallen. Migration 0143 löscht die Tabelle
  `api_v1_calls`.
- **`docs/openapi.json` (v1) ist entfernt**; der Vertrag steht allein in `docs/openapi-v2.json`.
- **Eigene Skripte, Überwachung und Reverse-Proxy-Regeln**, die noch `/api/v1/…` oder
  `/api/img-proxy` nennen, auf `/api/v2/…` umstellen. Wer eine eigene Caddyfile pflegt,
  streicht die `/api/v1/…`-Pfade unter `@anmeldung`.
- Sonst nichts von Hand zu tun; `docker compose up -d` spielt die Migration ein.

## 80. Step-up für vier Kontoschritte

- **E-Mail ändern, Passwort ändern, zweiten Faktor einrichten/abschalten/neue Codes und Konto
  löschen** verlangen wieder einen frischen Beweis, im Browser wie in der App: mit aktivem
  zweitem Faktor einen TOTP-Code, einen Wiederherstellungscode oder einen Passkey, sonst das
  aktuelle Passwort. Bei aktivem TOTP gilt das auch für Passkey anlegen und löschen. Jeder
  Schritt fragt einzeln, es gibt kein Zeitfenster. Alles andere bleibt ohne Rückfrage
  (Abschnitt 76).
- **Server und App zusammen aktualisieren.** Eine ältere App sendet bei diesen Schritten keinen
  Beweis und bekommt 400 (`current_password_required`/`second_factor_required`).
- **Zweiter Faktor verloren:** Ein Verwalter entfernt ihn unter Benutzerverwaltung (wirksam nach
  24 Stunden, Mail an das Konto); danach gilt wieder das Passwort.
- **Eigene Skripte** gegen diese Routen senden den Beweis mit: `password` (Profil:
  `password_current`, Passwortwechsel: `current`) oder `code` bzw. `passkey`. OpenAPI nennt die
  Routen mit `x-step-up`.

## 81. HSTS ohne Subdomains, Pixelgrenze für Bilder

- **`Strict-Transport-Security` trägt `includeSubDomains` nur noch mit
  `HSTS_INCLUDE_SUBDOMAINS=1`** (Vorgabe: aus). Bisher stand es immer da; ein Browser, der die
  App einmal über HTTPS sah, wollte dann auch andere Namen unter derselben Domain (Router,
  NAS) nur über HTTPS öffnen. Wer alle Namen unter der Domain über HTTPS betreibt, setzt die
  Variable in `.env`. Ein Browser vergisst die alte Regel erst nach `max-age` (ein Jahr).
- **Bilder über 40 Megapixel** bekommen keine Vorschau mehr, auch als WebP oder TIFF (sharp
  `limitInputPixels`); Jimp prüft die Abmessungen vor dem Dekodieren. Sonst nichts zu tun.

## 82. „Das war ich nicht – Konto sperren“ in den Hinweis-Mails

- Die Mails „Passwort geändert“ und „Zweiter Faktor abgeschaltet“ tragen einen Knopf
  **„Das war ich nicht – Konto sperren“** (Seite `/konto-sperren`, `POST /api/v2/auth/lock-account`).
  Er beendet alle Anmeldungen, App-Zugänge und Passkeys, verwirft eine offene Adressänderung und
  macht das Passwort unbrauchbar; danach hilft nur „Passwort vergessen“. Der Link gilt 7 Tage und
  einmal. Wer eine eigene Caddyfile pflegt, nimmt `/api/v2/auth/lock-account` wie
  `/api/v2/auth/email-not-me` unter `@anmeldung` auf.

<a id="datenschluessel-secret"></a>
## 83. Datenschlüssel wahlweise als Docker-Secret

Bisher liegt der Datenschlüssel in `./schluessel/datenschluessel` (Dienst `schluessel` legt ihn an).
Das bleibt die Vorgabe und braucht keine Änderung. Wer den Schlüssel lieber wie die Passwörter
als Docker-Secret führt (z. B. weil `./geheimnisse/` schon gesichert und verwaltet wird):

1. Server anhalten: `docker compose down`.
2. Den **bisherigen** Schlüssel übernehmen, nicht neu erzeugen — sonst sind alle gespeicherten
   Geheimnisse (Gutscheine, TOTP, SMTP-Passwort) unlesbar:
   `install -m 0400 ./schluessel/datenschluessel ./geheimnisse/data_key`
   (Eigentümer wie die übrigen Dateien in `./geheimnisse/`).
3. Starten mit der Zusatzdatei:
   `docker compose -f compose.yaml -f compose.data-key-secret.yaml up -d`.
   Sie setzt für `app` und `jobs` `DATA_KEY_FILE=/run/secrets/data_key` und hängt das Secret ein.
4. Prüfen: Das Protokoll von `app` meldet keinen neuen Schlüssel, Gutscheine lassen sich öffnen.
   Danach kann `./schluessel/datenschluessel` aus den Sicherungen neben `data/` verschwinden;
   aufbewahren gehört er wie `./geheimnisse/` getrennt von `data/`.

Fehlt `./geheimnisse/data_key`, verweigert der Server den Start („Docker secret … missing“),
statt einen neuen Schlüssel anzulegen. Ein Schlüsselwechsel (`scripts/rotate-data-key.sh`) liest
weiter `./schluessel/datenschluessel.alt` für den alten Schlüssel; den neuen danach wieder nach
`./geheimnisse/data_key` kopieren. `DATA_KEY` als Umgebungsvariable bleibt möglich, ist aber in
`docker inspect` sichtbar.
