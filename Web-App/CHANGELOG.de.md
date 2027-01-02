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

## [2.8.0] - 2027-01-02

### Sicherheit

- **Verlangt vielleicht einen Handgriff:** Der Betrieb verweigert den Start, wenn `TRUST_PROXY` das Docker-Gateway nennt oder `METRICS_TOKEN` kürzer als 24 Zeichen ist ([UPGRADE](docs/ops/UPGRADE.de.md#gateway-und-metrik-token)).
- Der Import der Einstellungsdatei verlangt Passwort oder Passkey ([UPGRADE](docs/ops/UPGRADE.de.md#einstellungen-import-step-up)).
- Wer einen Freigabe-Link hat, kann von einer Adresse aus nicht mehr die Codes der eingeladenen Person aufbrauchen.
- Jeder Rumpf einer Anfrage muss innert 10 Sekunden da sein, bis die Anmeldung feststeht, auch auf Pfaden, die es nicht gibt; die Wechselkurse der EZB entpacken sich auf höchstens 64 MiB, und eine verworfene Antwort eines fremden Servers beendet ihre Verbindung.
- Der Gutschein-Export nennt unlesbare Karten im Antwortkopf mit ihrer Kennung statt mit einer Kartennummer.
- Je Konto werden höchstens zwei Gutschein-Dokumente zugleich verarbeitet, und eine Datenbank, die für die Grenzen je Konto nicht antwortet, hält keine Anfragen mehr fest.

### Geändert

- PostgreSQL folgt dem offiziellen Tag `postgres:18-alpine` statt einem festen Digest: `docker compose pull` holt dessen Korrekturen ohne neues Release ([UPGRADE](docs/ops/UPGRADE.de.md#postgres-image)).

### Entfernt

- Das Image `brickinventory-postgres` wird nicht mehr gebaut. Nur eine eigene `compose.yaml` von vor 2.7.0 nutzte es noch; `check-image.sh` lehnt eine solche Datei ab und sagt, was zu tun ist ([UPGRADE](docs/ops/UPGRADE.de.md#eigenes-postgres-image)).

### Behoben

- Eine widerrufene oder gelöschte Freigabe verschwindet sofort aus «Deine Freigaben»; bisher blieb sie in der Liste stehen.
- Jeder CSV-Import nennt jede abgelehnte Zeile mit dem Grund, und gescheiterte Zeilen des Set-Imports behalten ihre Werte.
- Eine leere Liste sagt, warum sie leer ist (Katalog, Finanzen, Bauliste), und gescheiterte Seiten laden nach, sobald die Verbindung zurück ist.
- Ohne Mailserver sagt das Formular für Freigaben das von Anfang an, statt erst beim Senden zu scheitern.
- Die Prüfung der Einrichtung und die Dialoge lassen sich allein mit der Tastatur bedienen, und Meldungen verdecken den Titel eines Dialogs nicht mehr.
- Die Teilelisten grosser Haushalte antworten schneller.
- Die Android-App fragt nicht mehr auf jedem Gerät nach, wenn ein Zertifikat mit neuem Schlüssel erneuert wurde: Der Server weist ihn aus, indem er bei deinem Reverse-Proxy nachschaut (`PROXY_IP`, Port 443), ohne Einstellung. Wer TLS anderswo enden lässt, findet den Handgriff in einer Tabelle ([UPGRADE](docs/ops/UPGRADE.de.md#schluessel-behalten)).
- Der QR-Code nennt den Schlüssel des Servers auch dort, wo der Router den öffentlichen Namen nicht wieder nach innen führt, und die Seite der App zeigt Schlüssel und Prüfcode auch unter einem öffentlichen Zertifikat.
- Fusszeile und Link-Hinweis einer Mail kommen in der Sprache der Empfängerin oder des Empfängers.
- Ein Gast öffnet die Einzelheiten jedes freigegebenen Sets, nicht nur der ersten Treffer.
- Alte Namen von Einstellungen in `.env` erreichen den Server wieder, wenn Compose ihn startet.
- Ein CSV-Import von Teilen oder Minifiguren, den ein Neustart unterbricht, macht dort weiter, wo er stand, statt die Zeilen davor ein zweites Mal zu buchen. Eine unterbrochene Merkliste (BrickLink-XML) hält an und meldet, was sie angelegt hat.
- Der Papierkorb behält, was ein Set hatte: Anleitungen und Lagerort kommen mit ihm zurück. Er zeigt alle Einträge, seitenweise mit Gesamtzahl und Suche, statt nur die ersten. Dateien im Papierkorb zählen zum Speicherplatz.
- Ein Set, das in ein Konto mit eigenen Anleitungen dazu verschoben wird, bringt seine mit; bisher wurden sie gelöscht. Eine hochgeladene Datei zählt auch nach dem Verschieben zum Speicherplatz.
- Wer den letzten Kauf eines Sets, Teils oder einer Minifigur löscht, legt den ganzen Eintrag in den Papierkorb, und die Rückfrage sagt das. Bisher war er endgültig weg.
- Eine neue Menge lässt Preis und Zustand vorhandener Käufe in Ruhe, auch wenn eine ältere App sie mitschickt; die Antwort nennt sie in `ignored`. Preis und Zustand ändert man für sich oder bei den Käufen.
- Ein Teil oder eine Minifigur und der Kauf dazu werden zusammen gespeichert oder gar nicht, auch wenn derselbe Eintrag gerade gelöscht wird. Ein Lagerort wird nicht mehr gelöscht, während etwas hineingelegt wird.
- CSV-Importe nennen, was sie nicht lesen können, statt zu raten: Eine unlesbare Anzahl, Farb-ID oder Setnummer und ein Kaufdatum in der Zukunft sind Fehler ihrer Zeile, eine Datei eines anderen Imports wird abgelehnt, und nicht gelesene Spalten werden aufgezählt.
- Ein `Idempotency-Key` bei einem Datei-Upload wird abgelehnt: Eine zweite Datei unter demselben Schlüssel bekam die Antwort der ersten ([UPGRADE](docs/ops/UPGRADE.de.md#api-strenger)).

## [2.7.0] - 2027-01-01

### Geändert

- **Verlangt einen Handgriff:** BrickInventory bringt Caddy nicht mehr mit; HTTPS kommt vom eigenen Reverse-Proxy vor der
  App ([UPGRADE.md](docs/ops/UPGRADE.de.md#ohne-caddy)). `UPSTREAM_PROXY`, `BRICK_TLS` und die Variablen `CADDY_…` wirken
  nicht mehr; `PROXY_IP` nennt die Adresse des Proxys.
- Die Datenbank läuft auf dem offiziellen PostgreSQL-Image; ihre Rollen richtet das App-Image ein. Zu prüfen und zu
  ziehen ist nur noch ein Image dieses Projekts.

### Sicherheit

- Die App begrenzt selbst alle Anmeldepfade und übrigen offenen Pfade zusammen auf 120 Anfragen je Minute und Adresse;
  bisher tat das Caddy davor.

## [2.6.2] - 2027-01-01

### Behoben

- Wer von einer anderen Seite zu einer langen Liste mit Kacheln zurückkehrt (Teile, Minifiguren), sieht die Reihe nicht
  mehr, die zuvor gerade hinter der Kopfzeile verschwunden war.
- Die Seiten erscheinen beim Start schneller: Der Browser sucht nicht mehr für jede Schriftgrösse eine Systemschrift.

## [2.6.1] - 2026-12-31

### Behoben

- Lange Listen stehen nach dem Scrollen still. In den Finanzen zitterte die Seite nach dem Ziehen der Scrollleiste, wenn
  die Zeilen der Tabelle verschieden hoch waren.

## [2.6.0] - 2026-12-31

### Neu

- Das Preisdiagramm eines Sets auf der Merkliste zeigt den Neu- und den Gebraucht-Preis. Der Preisabruf holt für
  Merklisten-Sets beide; das kann je Set einen Aufruf mehr vom Tageskontingent des Preisdienstes brauchen. Eine Linie
  beginnt mit dem ersten abgerufenen Preis. Die Details eigener Sets, Teile und Minifiguren zeichnen weiterhin die
  erfassten Zustände.

### Geändert

- In den Finanzen und den anderen langen Tabellen scrollt nur noch die Seite. Die Scrollleisten in den Tabellen und der
  Knopf «Alle anzeigen» sind weg; die Zeilen erscheinen beim Scrollen, die Spaltenköpfe bleiben sichtbar. Nach dem
  Sortieren steht die Tabelle wieder bei der ersten Zeile.
- Die Filter der Teile stehen auf einer Zeile, samt dem Sprung zu einer Farbe oder Kategorie. Am Telefon liegt der Sprung
  hinter dem Filterknopf.
- Die Einstellung «Preise aufbewahren» heisst jetzt «Gültigkeit Preiscache»: Sie sagt, nach welcher Zeit ein Preis neu
  abgerufen wird.

### Behoben

- «Deine Freigaben» zeigt Name, Adresse und Rechte als Textzeilen statt in schmalen Spalten.
- Der Hinweis beim Preisdienst behauptete, jeder Dienst behalte einen eigenen Verlauf; seit 2.5.2 geht der Verlauf weiter.

## [2.5.2] - 2026-12-30

### Behoben

- Nach einem Wechsel zwischen BrickLink und Brick Owl geht der Preisverlauf weiter: Die früheren Preise des anderen
  Dienstes bleiben in den Details von Sets, Teilen und Minifiguren und in der Wertkurve der Finanzen, und beide Dienste
  werden genannt. Der heutige Preis kommt weiterhin nur vom gewählten Dienst, und Gewinn oder Veränderung seit gestern
  werden nur innerhalb eines Dienstes berechnet.

## [2.5.1] - 2026-12-30

2.5.0 gibt es nicht: Das Etikett wurde gesetzt, bevor die Fassung bereit war, und es erschien kein Image dazu.

Migration 0325.

### Neu

- Brick Owl hat jetzt wie die anderen Dienste eine Tagesgrenze: 5000 Aufrufe, änderbar im eigenen Abschnitt der
  Serververwaltung. Die Seite *Jobs* zeigt, wie viele davon heute verbraucht sind; alle vier Dienste stehen in einer Zeile.
- *Brick-Owl-IDs nachladen* ist ein eigener Job neben *BrickLink-IDs nachladen*, mit den gefundenen und den offenen Nummern.

### Geändert

- Die Seite *Hintergrundarbeiten* heisst jetzt *Jobs*.
- Die Tabelle der Auftragsarten steht auf dieser Seite immer ganz da, statt in einem niedrigen Fenster für sich zu rollen.

### Entfernt

- Der Hinweis zur letzten Sicherung auf dieser Seite. `backup.sh` hält die Zeit weiterhin fest, und
  `/api/v2/admin/cache-stats` liefert sie.

## [2.4.0] - 2026-12-29

Migrationen 0323–0324. Für Betreiber: Während der Minuten des Updates kann die alte Fassung keine neuen Marktpreise
speichern; der nächste Preislauf holt sie. Zurück auf eine ältere Fassung geht es danach nur mit der Sicherung
([`docs/ops/UPGRADE.md`](docs/ops/UPGRADE.de.md#preisdienst)).

### Neu

- Brick Owl als zweite Quelle für Marktpreise. Unter *Server-Verwaltung → Zeitpläne und Preise* wählst du den Dienst,
  BrickLink oder Brick Owl; der Schlüssel für Brick Owl kommt in einen eigenen Abschnitt. Jeder Dienst behält seine
  eigenen Preise und seinen eigenen Verlauf, du kannst jederzeit wechseln.
- Die Nummern beider Dienste liegen für Sets, Teile, Minifiguren und Farben nebeneinander, egal welcher Dienst gewählt
  ist; fehlende Brick-Owl-Nummern holt der Server nach. Wanted-Listen verwenden weiterhin die BrickLink-Nummern.
- Wo Marktpreise stehen, nennt die Seite den Dienst, von dem sie kommen, mit Link.

### Geändert

- Neue Installationen: `.env.example` setzt `LEGO_COM_REQUESTS=0`; der Server fragt damit nichts bei LEGO ab: kein
  Gutscheinguthaben, und Anleitungen, die bei LEGO liegen, behalten den Link statt einer lokalen Kopie. Eine bestehende
  `.env` bleibt, wie sie ist.
- Set-Detail, *Inhalt*: Der Link heisst «Teile & Minifiguren anzeigen», wie in der Android-App.
- *Mehr* zeigt den Hinweis, den BrickLink für die Nutzung seiner Schnittstelle vorschreibt, und eine Adresse für Fragen.
- Anleitungen: Als Erstes wird jetzt Brickset gefragt, dafür braucht es dessen Schlüssel; die Suche zählt zum Tageslimit.

### Entfernt

- Auslesen von Anleitungs-Links auf den Set-Seiten von Rebrickable: Deren Bedingungen erlauben automatische Zugriffe nur
  über die Schnittstelle und die Downloads. Bereits gespeicherte Anleitungen bleiben.

- Barcode-Suche bei UPCitemdb. Eine gescannte Schachtel wird im eigenen Katalog, bei Rebrickable und bei Brickset gesucht;
  einen Code, den keiner davon kennt, meldet die App als nicht gefunden, und du gibst die Set-Nummer selbst ein.

### Sicherheit

- `minimatch`, eine Bibliothek im ZIP-Datenexport, ist auf eine Fassung ohne die Schwachstelle GHSA-p9q2-3w37-w9wr
  aktualisiert.

## [2.3.1] - 2026-12-29

### Behoben

- Bauliste eines Sets: Die Leiste mit der Zahl fehlender Teile und «BrickLink XML» steht am Ende der Liste und liegt nicht
  mehr über den Zeilen.

## [2.3.0] - 2026-12-28

Migrationen 0312–0322. Betreiber: Ab diesem Update muss jeder App-Zugang seine Anfragen signieren; nutzt noch jemand
eine ältere App, zuerst [`docs/ops/UPGRADE.de.md`](docs/ops/UPGRADE.de.md#anfragesignatur-vorgabe) lesen.

### Sicherheit

- Jeder App-Zugang muss seine Anfragen mit dem Geräteschlüssel signieren, sobald der Server aktualisiert ist; angekündigt
  war bisher der 1. Februar 2027. Ein Zugang ohne Geräteschlüssel (ältere App oder ein Server, der die Zertifikate der App
  nicht nannte) endet, und du meldest dich einmal mit einer aktuellen App neu an; noch nicht gesendete Änderungen bleiben
  auf dem Gerät. Im Browser angelegte Tokens für eigene Skripte gelten nur noch zehn Minuten.
  `REQUEST_PROOF_REQUIRED_FROM` kann älteren Apps Zeit geben.
- Das Wiederherstellen einer Sicherung meldet alle ab: App-Tokens, Gastsitzungen, Einladungen und angekündigte Übernahmen
  aus der Sicherung enden, damit nichts seither Widerrufenes zurückkommt. `restore.sh --keep-access` behält sie für einen
  reinen Umzug.
- Gutschein-PDFs liest ein Prozess, der weder Dateien öffnen noch ins Netz kann.
- Die Sprach-Kopfzeile wird in linearer Zeit gelesen; eine Zeile voller Leerzeichen kostete ohne Anmeldung bis 75 ms
  Rechenzeit.

### Hinzugefügt

- Kann ein Telefon seinen Schlüssel dem Server nie nachweisen (entsperrter Bootloader, anderes Android-System), erfährt
  das die App, statt zum erneuten Anmelden zu raten. Betreiber können solche Geräte mit
  `REQUEST_KEY_WITHOUT_ATTESTATION=1` zulassen (Vorgabe aus, `PROTECTION_OFF_CONFIRMED` muss sie nennen); die Geräteliste
  kennzeichnet sie mit «Ohne Gerätenachweis».
- Set-Vorschläge nach Namen auch in der Bauliste und bei Preisalarmen; «kein Treffer» wird gesagt, die Zahl vorgelesen.
- Eine Seite zum vollständigen Entfernen des Servers, samt Wurzelzertifikat auf den Geräten
  ([`docs/ops/UNINSTALL.de.md`](docs/ops/UNINSTALL.de.md)).

### Geändert

- Die veröffentlichte Android-App gilt ohne Einstellung: Ihre Zertifikate sind im Server eingebaut, und
  `PASSKEY_ANDROID_CERTIFICATES` ergänzt weitere (`only:` ersetzt sie).
- Ohne gewählte Sprache richten sich Anmeldeseite und Servermeldungen nach deinem Browser, sonst erscheinen sie auf
  Englisch statt Deutsch. Mails an bestehende Konten behalten ihre Sprache; Einladungen zu Freigaben schreiben den letzten
  Tag in der Sprache der eingeladenen Person.
- Neue Installationen fragen Guthaben bei LEGO und eingescannte Anleitungen von brickinstructions.com erst ab, wenn ein
  Administrator es einschaltet (Einstellungen → Zeitpläne und Preise). Bestehende Installationen behalten beides.
- Preise, die älter als 90 Tage sind, bleiben einmal pro Woche statt täglich erhalten; der erste Preis und der letzte
  jedes Monats bleiben. Datenbank und Backups bleiben so klein, Gewinnzahlen ändern sich nicht.
- Finanzübersicht, Wertkurve und die Finanztabellen grosser Sammlungen öffnen deutlich schneller, ebenso die Teileliste
  eines Haushalts. Viele Finanzaufrufe eines Kontos bremsen die App nicht mehr für alle anderen; ist der Server
  ausgelastet, sagt er das und wann es wieder geht.
- «Teil hinzufügen» und «Minifigur hinzufügen» sind aufgebaut wie «Set hinzufügen», mit Abbrechen und Hinzufügen unter
  den Feldern.
- Preisalarme ohne BrickLink-Zugang sagen, dass kein Alarm auslösen kann, mit dem Weg zum Eintragen.
- Mehr: Haushalt, Freigaben, Android-App und Konto markieren «Mehr»; die Bauliste steht zuerst, der Papierkorb zuletzt.
- Hintergrundarbeiten: Die letzte Sicherung ist ein eigener Hinweis, eine Warnung, wenn sie fehlt oder alt ist.
- Die BrickLink-Schlüssel tragen die Namen von BrickLink; Pflichtfelder sind bei Freigaben und Preisalarmen markiert; die
  Warnung vor der unverschlüsselten Verbindung erscheint auf localhost nicht mehr.
- Die Schnittstelle und die Seiten von Rebrickable sehen «BrickInventory» statt eines Browsernamens; `IMG_USER_AGENT`
  gilt für jede Bildanfrage.
- `check-image.sh` geht ohne installiertes cosign (es startet dessen Container-Image, per Digest festgelegt), lehnt ein
  älteres Image als das installierte ab, ausser mit `--allow-downgrade`, und sagt, wenn die Dateien im Ordner zu einem
  anderen Release gehören.
- Für Skripte: Set- und Finanzlisten ohne `page_size` oder `cursor` enden am 31.12.2027 (Header `Sunset`);
  Browser-Sitzungen bekommen schon jetzt höchstens 500 Zeilen. `period` (Finanzen) und `source` (Minifiguren) nehmen nur
  ihre dokumentierten Werte an; alles andere ist 400 statt stillschweigend ein anderes Ergebnis.
- Installieren, Aktualisieren und «Selbst bauen» sind im README vollständig beschrieben: Die API-Schlüssel stehen dabei,
  ein Update holt auch die Dateien der passenden Fassung, und zum Selbstbauen sind alle drei Images genannt. Das README
  sagt auch, was es noch nicht gibt und dass ein KI-Agent den grössten Teil des Codes schreibt.

### Behoben

- CSV-Import: Preise werden in jeder üblichen Schreibweise gelesen (1'299.00, 1.299,00, 1,299.00, CHF 99.90). Ein Betrag,
  Zustand oder Datum, das nicht eindeutig ist, steht mit seiner Zeile da, statt falsch gespeichert oder weggelassen zu
  werden. Das gilt für Sets, Teile, Minifiguren, Merkliste und Preisalarme.
- Wird ein Set zweimal gleichzeitig gelöscht, liegt es nicht mehr doppelt im Papierkorb; ein im selben Moment erfasster
  Kauf aus dem Haushalt liegt mit darin.
- Preis und Zustand eines Kaufs werden zusammen oder gar nicht gespeichert; eine Bauliste speichert nie mehr fehlende
  Teile, als das Set hat, und eine negative Zahl bei «Vorhanden» zählt als nichts vorhanden.
- Die Wertkurve springt am Ende nicht mehr, wenn heute etwas mit seinem ersten Marktpreis dazugekommen ist. Lässt sich ein
  Teil der Finanztabellen nicht laden, sagt die Seite das, statt eine gekürzte Tabelle zu zeigen.
- Ein im falschen Moment abgebrochener Upload oder Export blockiert keine weiteren mehr bis zum Neustart des Servers. Ein
  kaputtes Upload-Formular ergibt eine klare Meldung (400) statt eines Serverfehlers, und ein vom Gerät abgebrochener
  Upload steht im Protokoll als Abbruch.
- Teile und Minifiguren: Ab etwa 150 von Hand erfassten Einträgen wächst die Seite beim Scrollen nicht mehr ins Leere;
  auch lange Listen erfasster Figuren bleiben schnell.
- Sammlung, Minifiguren, Merkliste und Teile: Scheitert das Nachladen, bleibt das Geladene stehen, und «Erneut versuchen»
  macht an der Stelle weiter.
- Offline: Suche, Filter und Sortierung, die den Server brauchen, sind gesperrt und sagen es, in den Finanzen geht die
  Suche weiter, und das Set-Detail zeigt den Marktpreis der Kachel. Die Offline-Kopie behält keine Listen mehr, die sie
  nicht braucht.
- Set-Detail: Esc in einem Feld schliesst den Dialog und klappt nicht mehr den Abschnitt für alle später geöffneten Sets
  zu.
- Einrichtung: «Weiter» speichert und prüft einen eingetippten Schlüssel, statt ihn zu verwerfen. Der bestätigte neue
  zweite Faktor gilt als Beweis für den nächsten Schritt; eine unveränderte Währung verlangt keinen. Die Prüfung vor der
  Anmeldung behauptet nicht mehr, das Startpasswort sei ersetzt.
- Anmeldung: Fehlt nur der Code, ist der Text neutral, und der Cursor steht im Code-Feld; wo schon einmal ein Code benutzt
  wurde, ist das Feld gleich offen.
- Ein Absender, mit dem keine Mail hinausginge, wird beim Speichern abgelehnt; ein früher gespeicherter wird in den
  Einstellungen und beim Start im Protokoll genannt.
- Solange die Guthabenabfrage bei LEGO ausgeschaltet ist, zeigt die Gutschein-Seite keine Abfrageknöpfe mehr und erwähnt
  keine nächtliche Abfrage.
- Telefon: Der Seitenname in der Kopfzeile ist auch in den Designs Stein, Noppe und Hochglanz lesbar. Bauliste: «Nach
  oben» verdeckt die letzten Knöpfe nicht, und «0 exportiert» ist weg. Kontrastmodus: Die aktuelle Seite und die gewählte
  Ansicht sind markiert. Importdialoge nennen die Zahl der Zeilen richtig.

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

[Unreleased]: https://github.com/addict85/BrickInventory/compare/v2.8.0...HEAD
[2.8.0]: https://github.com/addict85/BrickInventory/compare/v2.7.0...v2.8.0
[2.7.0]: https://github.com/addict85/BrickInventory/compare/v2.6.2...v2.7.0
[2.6.2]: https://github.com/addict85/BrickInventory/compare/v2.6.1...v2.6.2
[2.6.1]: https://github.com/addict85/BrickInventory/compare/v2.6.0...v2.6.1
[2.6.0]: https://github.com/addict85/BrickInventory/compare/v2.5.2...v2.6.0
[2.5.2]: https://github.com/addict85/BrickInventory/compare/v2.5.1...v2.5.2
[2.5.1]: https://github.com/addict85/BrickInventory/compare/v2.4.0...v2.5.1
[2.4.0]: https://github.com/addict85/BrickInventory/compare/v2.3.1...v2.4.0
[2.3.1]: https://github.com/addict85/BrickInventory/compare/v2.3.0...v2.3.1
[2.3.0]: https://github.com/addict85/BrickInventory/compare/v2.2.0...v2.3.0
[2.2.0]: https://github.com/addict85/BrickInventory/compare/v2.1.0...v2.2.0
[2.1.0]: https://github.com/addict85/BrickInventory/compare/v2.0.0...v2.1.0
[2.0.0]: https://github.com/addict85/BrickInventory/compare/v1.0.0...v2.0.0
[1.0.0]: https://github.com/addict85/BrickInventory/commits/v1.0.0
