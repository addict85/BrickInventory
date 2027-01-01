# Datenschutzerklärung – BrickInventory

*[English version below](#privacy-policy--brickinventory).*

Stand: 29. Dezember 2026

## Verantwortlich und Kontakt

BrickInventory ist ein privates Open-Source-Projekt.
Kontakt: **brickinventoryapp@gmail.com** oder über die
[GitHub-Issues](https://github.com/addict85/BrickInventory/issues).

## Grundsatz

Die Android-App „BrickInventory“ ist der Zugang zu einem **selbst betriebenen
BrickInventory-Server**. Die App spricht mit dem Server, dessen Adresse du selbst einträgst.
Öffnest du den Link einer Freigabe, spricht sie dafür auch mit dem Server, den dieser Link nennt;
sie zeigt dir den Namen und fragt, bevor sie ihn zum ersten Mal kontaktiert. Der Betreiber eines
Servers (beim eigenen meist du selbst oder dein Haushalt) ist für die dort gespeicherten Daten
verantwortlich. Die Entwickler der App erhalten keine Daten.

Die App enthält **keine Werbung, kein Tracking, keine Analyse- und keine Absturzdienste**.

## Welche Daten die App verarbeitet

| Daten | Zweck | Wo gespeichert |
|---|---|---|
| Benutzername, Passwort (nur bei der Anmeldung), E-Mail-Adresse (optional) | Anmeldung und Kontoverwaltung | auf deinem Server |
| Sammlung: Sets, Teile, Figuren, fehlende Teile eines Sets, Lagerorte, Kaufpreise, Merkliste, Preisalarme | Inventar und Bewertung | auf deinem Server; eine Kopie zur Offline-Nutzung verschlüsselt auf dem Gerät |
| Gutscheine (Nummer, PIN, Betrag, PDF) | Gutscheinverwaltung | verschlüsselt auf deinem Server; auf dem Gerät verschlüsselt Betrag, Währung, die letzten vier Ziffern der Nummer sowie Erfassungs- und Abfragezeit für die Liste ohne Verbindung; ganze Nummer, PIN und PDF nur zur Anzeige |
| Anmelde-Token, Server-Adresse, Geräteschlüssel | angemeldet bleiben, Gerät freigeben | verschlüsselt im Android-Keystore des Geräts |
| Passkeys | Anmeldung ohne Passwort | im Passwort-Manager des Geräts (Android/Google) |
| Freigaben: E-Mail-Adresse und Name der eingeladenen Person, der in der Einladung genannte eigene Name, gewählte Bereiche, Zugriffe (Zeit, Browser oder App, ohne Adresse) | einer Person ohne Konto Teile der Sammlung zum Ansehen zeigen | auf deinem Server; Link, Code und Gastsitzung nur als SHA-256-Wert |
| Als Gast einer Freigabe: Gastzugang, Server-Adresse | geteilte Sammlung ansehen | Gastzugang verschlüsselt auf dem Gerät; die gezeigten Daten nur im Speicher, nicht auf dem Gerät gespeichert |

## Berechtigungen

- **Internet / Netzwerkstatus:** Verbindung zu deinem Server.
- **Kamera:** nur zum Scannen von Barcodes und zum Lesen von Setnummern. Die Erkennung läuft
  auf dem Gerät (Google ML Kit); Bilder werden nicht gespeichert und nicht übertragen. Das
  Erkennungsmodell für Barcodes stellen die Google-Play-Dienste bereit. Die freie Fassung ohne
  Store enthält weder ML Kit noch die Google-Play-Dienste: Sie liest Barcodes selbst (ZXing),
  erkennt keine aufgedruckten Nummern, und Passkeys gehen erst ab Android 14.
- **Biometrie / Gerätesperre:** nur lokal, um sensible Schritte (z. B. Gutscheinnummern) zu
  bestätigen. Biometrische Daten verlassen das Gerät nie und sind der App nicht zugänglich.
- **Benachrichtigungen:** Fortschritt und Abschluss von CSV-Import und PDF-Export sowie
  Preisalarme.
- **Start nach dem Neustart:** geplante Hintergrundaufgaben (z. B. Preisalarm, Widget) laufen
  nach einem Neustart weiter.
- **Wake-Lock:** hält das WLAN wach, solange eine Bauanleitung (PDF) heruntergeladen wird.

## Dritte

Die App selbst überträgt keine Daten an Dritte. **Dein Server** ruft folgende Dienste auf
(nur über HTTPS; Weiterleitungen folgt er nur zu diesen Hosts). Dabei
erfährt der jeweilige Dienst die IP-Adresse deines Servers, nicht die deines Geräts.

| Host | Wofür | Was übertragen wird |
|---|---|---|
| `api.bricklink.com` | Preise und Katalogdaten | Set-, Teile- und Figurennummern; die BrickLink-API-Schlüssel des Betreibers (OAuth) |
| `api.brickowl.com` | Preise und Nummern-Zuordnung, sobald ein Schlüssel eingetragen ist | Setnummern, Teile- und Figurennummern, die in den Listen von Brick Owl fehlen; der Brick-Owl-API-Schlüssel des Betreibers. Die Preise lädt der Server als ganze Liste, nicht je Artikel |
| `www.bricklink.com`, `img.bricklink.com` | Bilder | Set-, Teile- und Figurennummern (in der Adresse des Bildes) |
| `rebrickable.com`, `cdn.rebrickable.com` | Katalog (Sets, Teile, Figuren, Farben, Themen), Bilder, Katalog-Downloads | Set-, Teile- und Figurennummern, gescannte Barcodes (Suche); der Rebrickable-API-Schlüssel des Betreibers |
| `brickset.com`, `images.brickset.com` | Setdaten, Bauanleitungen, Bilder | Setnummern, gescannte Barcodes; der Brickset-API-Schlüssel des Betreibers (kein Brickset-Benutzerkonto) |
| `www.lego.com` | Guthaben von LEGO-Gutscheinen | **Gutscheinnummer und PIN** des abgefragten Gutscheins, das gewählte Land; nur wenn du das Guthaben abfragst. Der Server meldet sich dafür als Gast an, nicht mit einem LEGO-Konto. |
| `lego.com`, `www.lego.com`, `assets.lego.com`, `lego.brickinstructions.com`, `bdpinstructions.s3.amazonaws.com` | Bauanleitungen (PDF und Vorschaubilder) | Setnummern |
| `www.ecb.europa.eu` | Wechselkurse | nichts ausser der Abfrage selbst |
| `android.googleapis.com` | Sperrliste der Android-Geräteschlüssel (Key Attestation) | nichts ausser der Abfrage selbst |
| Mailserver des Betreibers (SMTP) | Bestätigungs- und Hinweis-Mails | Empfängeradresse, Benutzername und Inhalt der Mail |

Die API-Schlüssel trägt der Betreiber ein; ohne Schlüssel unterbleibt die jeweilige Abfrage.
Links zu BrickLink, Brick Owl oder Toppreise in der Oberfläche öffnet dein Browser, nicht der Server.

## Speicherdauer und Löschung

Daten bleiben auf deinem Server, bis du sie löschst. In der App kannst du dein Konto löschen.

Auf dem Gerät:

- **Beim Abmelden** löscht die App das Anmelde-Token, die Kopie der Sammlung, Bilder und Dateien des
  Kontos. Änderungen, die noch nicht beim Server angekommen sind, verwirft sie, wenn du dich selbst
  abmeldest oder die App-PIN zu oft falsch eingegeben wurde. Endet die Sitzung sonst (Ablauf, Widerruf, neues Passwort, anderer Server), bleiben sie
  verschlüsselt auf dem Gerät und gehen bei der nächsten Anmeldung mit demselben Konto hinaus.
- **Freigaben, die du als Gast erhalten hast,** gehören zu keinem Konto und bleiben nach dem Abmelden,
  bis du sie entfernst, beim Abmelden mitlöschen lässt oder dein Konto löschst.
- **Einstellungen des Geräts** (Sprache, Darstellung, Server-Adresse, bestätigtes Zertifikat) bleiben.
- **Beim Deinstallieren** entfernt Android alle lokal gespeicherten Daten der App.

Daten zur IP-Adresse speichert der Server nur zum Schutz der Anmeldung und nur befristet:

- **Zähler gegen Missbrauch** (Anmeldeversuche, Links aus Mails): enthalten die IP-Adresse
  (bei IPv6 den Netzanteil) und werden einen Tag nach dem letzten Versuch gelöscht.
- **Bekannte Anmeldeorte:** ein Schlüsselwert (HMAC) aus Adresse und Konto, aus dem sich die
  Adresse nicht zurückrechnen lässt; gelöscht 30 Tage nach der letzten Anmeldung von dort.
- **Bekannte Geräte (Web-Oberfläche):** Bei der Anmeldung im Browser setzt der Server ein
  Cookie `__Host-device` (ohne HTTPS `device`) mit einer verschlüsselten Zufallszahl, nur für
  diesen Server, 400 Tage gültig. Gespeichert wird nur ihr SHA-256-Wert mit Zeit der ersten und letzten
  Anmeldung, damit eine Anmeldung von einem neuen Gerät per Mail gemeldet werden kann. Der Wert
  wird 400 Tage nach der letzten Anmeldung mit diesem Gerät gelöscht; übrig bleibt nur der
  Vermerk, dass sich das Konto schon einmal angemeldet hat.
- **Meldungen neuer Anmeldungen:** Art (Browser oder App), Gerätebezeichnung (z. B.
  „Firefox · Linux“ oder der Name des App-Zugangs) und Zeitpunkt; gelöscht nach 90 Tagen.
- **App-Zugänge und QR-Kopplungen:** nur der Adressbereich (/24 bzw. /48), solange der
  Zugang besteht; eine QR-Kopplung wird eine Stunde nach Ablauf gelöscht.
- **Freigaben:** Die eingeladene Adresse bekommt die Einladung und beim ersten Öffnen je Gerät einen
  Code (15 Minuten gültig). Eine Gastsitzung endet mit Widerruf oder Ablauf der Freigabe und nach
  30 Tagen ohne Nutzung; im Browser liegt sie verschlüsselt in einem Cookie `__Host-bim.share`
  (ohne HTTPS `bim.share`). Je Freigabe bleiben die letzten 50 Zugriffe (Zeit und Art, keine Adresse). Eine
  beendete Freigabe wird mit Adresse, Sitzungen und Zugriffen 90 Tage nach ihrem Ende gelöscht,
  sobald der Besitzer seine Freigaben öffnet. Die Zähler gegen Missbrauch (Code anfordern und
  bestätigen) enthalten die IP-Adresse wie oben.
- **Protokoll:** Anmeldeereignisse mit Adresse stehen im Server-Protokoll; die Kopie in der
  Datenbank (Verwaltung → Protokoll) wird nach 48 Stunden gelöscht. Ein Zugriffsprotokoll
  führt der Reverse-Proxy des Betreibers; was darin steht und wie lange, bestimmt der Betreiber. Docker behält von den
  Protokollen der App höchstens 5 × 10 MB je Container (`compose.yaml`).

## Deine Rechte

Da die Daten auf einem von dir oder deinem Haushalt betriebenen Server liegen, wende dich für
Auskunft, Berichtigung oder Löschung an dessen Betreiber. Fragen zur App beantworten wir unter
der oben genannten Adresse.

## Änderungen

Änderungen an dieser Erklärung werden in diesem Dokument veröffentlicht.

---

# Privacy Policy – BrickInventory

Last updated: 29 December 2026

## Controller and contact

BrickInventory is a private open-source project.
Contact: **brickinventoryapp@gmail.com** or via
[GitHub Issues](https://github.com/addict85/BrickInventory/issues).

## Principle

The Android app "BrickInventory" is a client for a **self-hosted BrickInventory server**. The
app talks to the server whose address you enter. If you open the link of a share, it also talks to
the server named in that link; it shows you the name and asks before contacting it for the first
time. The operator of a server (for your own usually you or your household) is responsible for the
data stored there. The app's developers receive no data.

The app contains **no ads, no tracking, no analytics and no crash-reporting services**.

## Data processed by the app

| Data | Purpose | Stored |
|---|---|---|
| Username, password (only at sign-in), e-mail address (optional) | sign-in and account management | on your server |
| Collection: sets, parts, minifigures, missing parts of a set, storage locations, purchase prices, wanted list, price alerts | inventory and valuation | on your server; an encrypted copy on the device for offline use |
| Vouchers (number, PIN, amount, PDF) | voucher management | encrypted on your server; on the device, encrypted, the amount, currency, last four digits of the number and the times of entry and balance check for the list without a connection; full number, PIN and PDF only for display |
| Sign-in token, server address, device key | staying signed in, device approval | encrypted in the device's Android Keystore |
| Passkeys | password-less sign-in | in the device's password manager (Android/Google) |
| Shares: e-mail address and name of the invited person, the own name given in the invitation, chosen areas, accesses (time, browser or app, no address) | showing parts of the collection to a person without an account, view only | on your server; link, code and guest session only as SHA-256 values |
| As the guest of a share: guest access, server address | viewing a shared collection | guest access encrypted on the device; the data shown only in memory, not stored on the device |

## Permissions

- **Internet / network state:** connection to your server.
- **Camera:** only to scan barcodes and read set numbers. Recognition runs on the device
  (Google ML Kit); images are neither stored nor transmitted. Google Play services provide the
  barcode recognition model. The free version without a store contains neither ML Kit nor Google
  Play services: it reads barcodes itself (ZXing), does not recognise printed numbers, and passkeys
  need Android 14 or later.
- **Biometrics / device lock:** used locally only, to confirm sensitive steps (e.g. voucher
  numbers). Biometric data never leaves the device and is not accessible to the app.
- **Notifications:** progress and completion of CSV import and PDF export, and price alerts.
- **Run at startup:** scheduled background work (e.g. price alerts, the widget) continues after a
  reboot.
- **Wake lock:** keeps Wi-Fi awake while a building instruction (PDF) downloads.

## Third parties

The app itself sends no data to third parties. **Your server** contacts the following services
(HTTPS only; it follows redirects only to these hosts). Each service sees
your server's IP address, not your device's.

| Host | Purpose | Data sent |
|---|---|---|
| `api.bricklink.com` | prices and catalogue data | set, part and minifigure numbers; the operator's BrickLink API keys (OAuth) |
| `api.brickowl.com` | prices and matching of numbers, once a key is entered | set, part and minifigure numbers missing in Brick Owl's lists; the operator's Brick Owl API key. The server loads the prices as a whole list, not per item |
| `www.bricklink.com`, `img.bricklink.com` | images | set, part and minifigure numbers (in the image URL) |
| `rebrickable.com`, `cdn.rebrickable.com` | catalogue (sets, parts, minifigures, colours, themes), images, catalogue downloads | set, part and minifigure numbers, scanned barcodes (search); the operator's Rebrickable API key |
| `brickset.com`, `images.brickset.com` | set data, building instructions, images | set numbers, scanned barcodes; the operator's Brickset API key (no Brickset user account) |
| `www.lego.com` | balance of LEGO gift cards | **card number and PIN** of the card queried and the chosen country; only when you check the balance. The server signs in as a guest, not with a LEGO account. |
| `lego.com`, `www.lego.com`, `assets.lego.com`, `lego.brickinstructions.com`, `bdpinstructions.s3.amazonaws.com` | building instructions (PDF and previews) | set numbers |
| `www.ecb.europa.eu` | exchange rates | nothing beyond the request itself |
| `android.googleapis.com` | revocation list of Android device keys (key attestation) | nothing beyond the request itself |
| the operator's mail server (SMTP) | confirmation and notice mails | recipient address, username and the mail's content |

The operator enters the API keys; without a key the respective lookup does not happen. Links to
BrickLink, Brick Owl or Toppreise in the interface are opened by your browser, not by the server.

## Retention and deletion

Data stays on your server until you delete it. You can delete your account in the app.

On the device:

- **When you sign out**, the app deletes the sign-in token, the copy of the collection, and the
  account's images and files. Changes that have not reached the server yet are discarded when you
  sign out yourself or the app PIN was entered wrong too often. If the session ends otherwise (expiry, revocation, new password, another
  server), they stay encrypted on the device and are sent at the next sign-in with the same account.
- **Shares you received as a guest** belong to no account and stay after signing out until you remove
  them, have them deleted while signing out, or delete your account.
- **Device settings** (language, appearance, server address, confirmed certificate) stay.
- **When you uninstall**, Android removes all locally stored data of the app.

The server keeps IP-related data only to protect sign-in, and only for a limited time:

- **Abuse counters** (sign-in attempts, links from mails): contain the IP address (for IPv6 the
  network part) and are deleted one day after the last attempt.
- **Known sign-in places:** a keyed hash (HMAC) of address and account from which the address
  cannot be recovered; deleted 30 days after the last sign-in from there.
- **Known devices (web interface):** when you sign in with a browser, the server sets a cookie
  `__Host-device` (`device` without HTTPS) holding an encrypted random number, for this server
  only and valid for 400 days. Only its SHA-256 value is stored, with the time of the first and last
  sign-in, so that a sign-in from a new device can be reported by mail. The value is deleted 400
  days after the last sign-in with that device; only the note that the account has signed in
  before remains.
- **Notices of new sign-ins:** kind (browser or app), device name (e.g. "Firefox · Linux" or the
  name of the app token) and time; deleted after 90 days.
- **App tokens and QR pairings:** only the address range (/24 or /48), as long as the token
  exists; a QR pairing is deleted one hour after it expires.
- **Shares:** the invited address gets the invitation and, the first time it is opened on a device,
  a code (valid for 15 minutes). A guest session ends when the share is revoked or expires and
  after 30 days without use; in a browser it is an encrypted cookie `__Host-bim.share` (`bim.share`
  without HTTPS). Per share the last 50 accesses are kept (time and kind, no address). An ended share is
  deleted with its address, sessions and accesses 90 days after its end, as soon as the owner opens
  their shares. The abuse counters (requesting and confirming a code) contain the IP address as
  above.
- **Logs:** sign-in events with the address are in the server log; the copy in the database
  (Administration → Log) is deleted after 48 hours. An access log is kept by the
  operator's reverse proxy; the operator decides what it contains and for how long. Of the app's own logs Docker keeps
  at most 5 × 10 MB per container (`compose.yaml`).

## Your rights

As the data lives on a server operated by you or your household, contact its operator for
access, correction or deletion. Questions about the app are answered at the address above.

## Changes

Changes to this policy are published in this document.
