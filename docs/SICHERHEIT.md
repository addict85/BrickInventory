# Sicherheit der Web-App: Zusammenfassung

*Deutsche Zusammenfassung · Original und verbindlich: [SECURITY-DESIGN.md](SECURITY-DESIGN.md) (englisch)*

Diese Seite sagt auf wenigen Seiten, wovor die Web-App schützt, womit, und was offen bleibt. Zahlen,
Dateien, Tests und Begründungen stehen im englischen Original. Weicht diese Seite davon ab, gilt das
Original.

## Was geschützt wird

| Wert | Wo |
|---|---|
| Konten, Passwort-Hashes, Sitzungen, App-Zugänge, Passkeys | PostgreSQL; Geheimnisse nur als Hash |
| Sammlung, Kaufpreise, Finanzen je Konto und Haushalt | PostgreSQL, mit Zeilenschutz je Konto |
| Gutschein-PIN, TOTP-Geheimnis, API-Schlüssel, SMTP-Passwort | PostgreSQL, mit dem Datenschlüssel verschlüsselt |
| Gutschein-PDFs | `data/vouchers/`, verschlüsselt |
| Datenschlüssel | eigenes Docker-Secret oder eigener Ordner, nie in der Sicherung |
| TLS-Zertifikat und sein Schlüssel | beim Reverse-Proxy des Betreibers, nie in der App |
| Freigaben: Links, Codes, Gastsitzungen | PostgreSQL; nur als Hash |

## Gegen wen

1. **Im eigenen Netz:** jemand liest oder verändert den Verkehr.
2. **Aus dem Internet:** jemand rät Passwörter oder lockt dich auf eine fremde Seite.
3. **Ein anderes Konto** auf demselben Server will deine Daten sehen.
4. **Ein böswilliger Upload:** PDF, Bild oder ZIP mit falschem Inhalt.
5. **Der Gast einer Freigabe** will mehr sehen als freigegeben oder etwas ändern.
6. **Fremder Code im Prozess**, etwa durch ein gekapertes npm-Paket.

## Womit

- **Transport:** Nur HTTPS. Davor steht der Reverse-Proxy des Betreibers; die App veröffentlicht keinen Port. Die
  Android-App verweigert `http://` und bekommt den Fingerabdruck einer eigenen CA über den QR-Code.
- **Anmeldung:** Passwörter mit argon2id, Sperre je Konto mit wachsender Wartezeit, zweiter Faktor für
  alle Konten (abschaltbar), Passkeys. Ein neues Gerät löst eine Mail aus; ihr Link sperrt das Konto.
- **Bestätigung für alles Dauerhafte:** Passwort, E-Mail, zweiter Faktor, Löschen und jeder neue Zugang
  verlangen Passwort oder Code noch einmal. Eine gestohlene offene Sitzung reicht dafür nicht.
- **App-Zugänge gehören zum Gerät:** Die App signiert jede Anfrage mit einem Schlüssel aus dem
  Android-Keystore. Ein kopiertes Token nützt dann nichts. Das ist Pflicht; nur mit
  `REQUEST_PROOF_REQUIRED_FROM` gewährt der Betreiber älteren Apps eine Frist.
- **Fremde Konten:** Die Datenbank prüft selbst, welches Konto fragt, und gibt nur dessen Zeilen und die
  seines Haushalts heraus. Ein vergessener Filter im Code öffnet damit kein fremdes Konto. Kein Dienst
  läuft als Superuser.
- **Browser:** strenge Content-Security-Policy ohne Inline-Skripte, Trusted Types, Prüfung von Herkunft
  und Host, Cookies nur über HTTPS und nur für die eigene Seite.
- **Uploads:** Typ, Grösse und Inhalt werden geprüft, PDFs in einem eigenen Prozess mit Grenzen gelesen;
  je Konto gilt ein Kontingent.
- **Abrufe nach aussen:** ein einziger Weg, nur https, feste Liste erlaubter Server.
- **Freigaben:** Link und Code aus der Mail, nur lesen, nur die gewählten Bereiche, jederzeit
  widerrufbar. Kaufpreise blendet die Datenbank aus, nicht erst die Oberfläche.
- **Ruhende Daten:** Sicherungen sind verschlüsselt und enthalten den Datenschlüssel nicht.
- **Lieferkette:** Images sind signiert und tragen eine Stückliste; `check-image.sh` prüft sie vor jedem
  Update. Abhängigkeiten und Images werden bei jedem Lauf der CI auf bekannte Lücken geprüft.

## Android: Resilienz

- Tokens und Offline-Daten liegen verschlüsselt auf dem Gerät. Mit der strengen Sperre sind die Schlüssel
  nur nach dem Entsperren brauchbar.
- Die App-Sperre ohne strenge Sperre ist nur ein Sichtschutz.
- Play Integrity ist bewusst nicht eingebaut, weil es Geräte mit freien Android-Fassungen aussperren
  würde.
- Der Signaturschlüssel der Play-Fassung liegt bei Google, nicht bei GitHub.

<a id="bekannte-restrisiken"></a>

## Bekannte Restrisiken

Bewusst getragen; die vollständige Liste mit den ausgleichenden Kontrollen steht im Original unter
[Known residual risks](SECURITY-DESIGN.md#bekannte-restrisiken). Die wichtigsten:

- **Eine gestohlene Sitzung** liest und ändert die Sammlung, bis sie endet.
- **Fremder Code im Web-Prozess** kann Konto für Konto handeln und sieht, was gerade durch ihn läuft.
- **Der Datenschlüssel liegt auf demselben Rechner.** Er schützt Sicherungen, nicht einen übernommenen
  Server.
- **Ein Verwalter kann jedes Konto zurücksetzen.** Das wird angekündigt, gemailt und protokolliert, aber
  nicht verhindert.
- **Die erste Kopplung der eigenen CA** im Browser hängt daran, dass du den Fingerabdruck vergleichst.
- **Wer den Freigabelink hat und das Postfach des Gasts mitliest**, sieht die freigegebenen Bereiche.
- **Wer das Postfach eines Kontos liest**, kann es sperren und zurücksetzen.
- **Ältere Apps und Geräte ohne geprüften Schlüssel** sind bis zum Stichtag nicht an das Gerät gebunden.
- **Geräte, für deren Schlüssel Android nicht bürgt** (entsperrter Bootloader, anderes System), bindet der
  Server nur mit `REQUEST_KEY_WITHOUT_ATTESTATION`. Schadsoftware auf so einem Gerät kann Token und Schlüssel
  zusammen kopieren.

## Eine Lücke melden

Bitte nicht öffentlich: [SECURITY.de.md](../SECURITY.de.md).
