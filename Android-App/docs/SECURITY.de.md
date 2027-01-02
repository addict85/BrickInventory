# Datenschutz und Sicherheit der App

*Deutsch · [English](SECURITY.md)*

Mit wem die App spricht, wie sie das Netz absichert, was sie auf dem Gerät ablegt und wie sie sich gegen Manipulation schützt. Die Regeln dahinter stehen in [INVARIANTEN.md](../INVARIANTEN.md).

## Datenschutz: mit wem die App spricht

- **Dein Server** — alles, was zum Konto gehört. Auch Bilder kommen nur über seinen
  Proxy; der Bild-Client lässt keine Anfrage an ein CDN durch (`network/util/ImageHosts.kt`).
- **Google Play-Dienste** — Barcode-Scan (ML Kit, nachgeladen) und Passkeys
  (Credential Manager). Barcode-Scan und Texterkennung laufen auf dem Gerät. Den Weg,
  über den ML Kit Nutzungsstatistiken an Google meldet (datatransport, Backend `cct`
  zu `firebaselogging.googleapis.com`), nimmt das App-Manifest heraus; die Prüfung
  des fertigen APK (`tools/manifest-check.py`) ist rot, sobald er wieder drin ist.
  Was die Play-Dienste in ihrem eigenen Prozess senden, regelt Google.
  Für die freie Fassung ohne Store gilt das nicht: Sie enthält keine Google-Dienste, liest Barcodes mit
  ZXing und keine aufgedruckten Nummern, und Passkeys gibt es erst ab Android 14; die Datenschutzkarte der App sagt es.
- **Server einer geteilten Sammlung** — nur wenn du eine Freigabe öffnest
  (`feature-share`, ohne Konto und ohne eigenen Server): Code-Mail anfordern, Code
  bestätigen, dann die freigegebenen Listen und Bilder mit `Authorization: Share …`.
  Ein eigener Client je Freigabe-Server, ohne den Wächter des Kontos (das Konto-Token
  geht nie dorthin) und ohne Nutzer-CAs.
- **Browser-Ziele** (BrickLink, Hersteller-Anleitungen) — nur auf Tipp.

Dieselbe Liste zeigt die App unter Einstellungen → Datenschutz.

## Sicherheit im Netz

**Nur https.** Die Release-App sendet nichts unverschlüsselt. Zwei Linien:
der Wächter (`network/di/ServerGuard.kt`) bricht jede http-Anfrage vor dem Netz ab,
und die Network-Security-Config (`app/src/main/res/xml/`) verbietet Klartext
für alle Hosts. Nur der Debug-Build darf http zu `localhost`, `127.0.0.1` und
`10.0.2.2` (Emulator), festgelegt in `app/src/debug/res/xml/` und
`NetworkPolicy.DEVELOPMENT_HOSTS`. Eine noch gespeicherte `http://`-Adresse
führt beim Start in die Einrichtung mit einer Anleitung (QR neu scannen oder
https-Adresse eintragen).

**Wem die App beim eigenen Server vertraut** (`security/ServerTrust.kt`):

| Weg | Was passiert |
| --- | --- |
| QR-Code mit `fp` | Der Fingerabdruck (SHA-256 des öffentlichen Schlüssels der eigenen Wurzel des Betreibers) gilt schon für die erste Anfrage, gespeichert wird er erst nach gelungener Anmeldung. Ein Code kann von jedem stammen: Ohne Abtippen gilt er nur, wenn er auf eine System-Wurzel zeigt (deren Kette ohnehin öffentlich gültig sein muss) oder dem schon bestätigten Pin entspricht. Sonst verlangt der Dialog einen Vergleich mit der Webapp, beim ersten Einrichten wie bei einem abweichenden Pin: Die App zieht nach dem Scan eine sechsstellige Zufallszahl (`CompareCode.nonce`), man tippt sie in der Webapp unter dem QR-Code ein, die Webapp zeigt den Vergleichscode `SHA-256("brickinventory-compare:v1:" + fp + ":" + Zahl)` → 6 Ziffern (`shared/pairing-compare-code.json`), die App zeigt ihren aus dem `fp` des Codes, „Stimmt überein“ bestätigt. Weil die Zahl erst nach dem Scan entsteht, hat ein untergeschobener Code seinen Schlüssel schon festgelegt: Er trifft den Code der Webapp mit 10⁻⁶ je Versuch; vorab gerechnete Schlüssel heben das höchstens in die Grössenordnung 10⁻⁵, auch wer den Bildschirm der Webapp sieht, gewinnt nichts. Restrisiko: Wer „Stimmt überein“ ohne Hinsehen tippt, prüft nichts — wie bei jedem Kurzvergleich. Die letzten 32 Hex-Zeichen (128 Bit) aus der Webapp (Menü unter dem Namen → Android-App → Server-Zertifikat) bleiben hinter „Stattdessen den Prüfcode abtippen“. |
| QR-Code mit `leaf` | Neuere Webapps nennen zusätzlich den Schlüssel des Server-Zertifikats. Solange der Code gehalten wird, muss der Server genau diesen Schlüssel zeigen, sonst geht nichts hinaus und der Dialog „Der Server passt nicht zum QR-Code“ lässt sich nicht bestätigen. Passt er und ist die Kette öffentlich gültig (erster Kontakt oder neuer Schlüssel unter einer System-Wurzel), beantwortet der Code die Frage selbst (`QrPinRules.afterCertificateQuestion` → `confirmByLeaf`, derselbe Vergleich wie ein Scan im Dialog), ohne zweiten Scan und ohne Abtippen. Wurzel und Blatt werden dabei nur gehalten (`HeldPins`) und erst nach bestätigter Kopplung und dem Ja zum Konto gespeichert; scheitert oder endet die Kopplung vorher, bleibt nichts zurück. Unter einer unbekannten oder Nutzer-CA, oder wenn schon ein anderer Pin gilt, beantwortet `leaf` nichts: Ein Code kann von jedem stammen, der Dialog verlangt wie bei `fp` das Abtippen. Codes ohne `leaf` (ältere Server) und unbekannte Felder liest die App wie bisher. |
| Adresse von Hand | Beim ersten Kontakt bricht der Handshake ab, bevor etwas gesendet wird. Ein Dialog zeigt den Fingerabdruck in derselben Schreibweise wie die Webapp im Menü unter dem Namen → Android-App → Server-Zertifikat (`AB:CD:…`): bei einer Kette, die das System kennt (öffentliche CA), den der Wurzel aus dem System-Speicher, sonst den des obersten Zertifikats der Kette. Gespeichert wird er erst, wenn der Fingerabdruck abgeschrieben ist (Zertifikatdetails des Browsers am Rechner, oberstes Zertifikat) oder ein QR-Code der Webapp passt: der Zertifikat-Code über den ganzen Fingerabdruck, der Anmelde-Code unter Mehr → Android-App über sein `leaf` (alle 32 Bytes gegen das gezeigte Blatt, auch unter öffentlicher CA). Der Scan ist im Dialog der Hauptweg, Abtippen steht hinter „Ohne QR-Code“ — auf allen Android-Versionen: Dass das System Certificate Transparency auch auf dem eigenen TrustManager-Pfad der App durchsetzt, ist nicht belegt, ein Tipp genügt darum nie. |
| Zertifikat später anders | Passt keine Kette mehr zum gespeicherten Fingerabdruck, geht nichts hinaus. Der Dialog zeigt den bisherigen und den neuen Fingerabdruck; übernommen wird nur, wenn man mindestens die letzten 32 Hex-Zeichen des neuen aus einer zweiten Quelle abschreibt (Webapp oder Zertifikatdetails des Browsers) — oder per neuem QR-Code. |
| Neuer Serverschlüssel unter öffentlicher CA | Ist eine System-Wurzel gepinnt, merkt sich die App zusätzlich den Schlüssel des Blatts (zweiter Pin, `host:port#blatt`). Zeigt der Server später einen anderen, geht nichts hinaus — auch wenn dasselbe Zwischenzertifikat ihn unterschrieben hat: Wer kurz den DNS-Eintrag oder DynDNS-Namen kontrolliert, bekommt ein Zertifikat genau dieses Zwischenzertifikats. Der Dialog „Der Server hat einen neuen Schlüssel“ nennt beide; übernommen wird erst mit dem Zertifikat-Code oder Anmelde-Code der Webapp (Scan, Hauptweg) oder mit abgeschriebenem neuem Fingerabdruck, still nur über einen Code mit `fp` vom angemeldeten Bildschirm. Ältere Fassungen ohne zweiten Pin merken ihn beim nächsten Verbindungsaufbau. |
| Bereits angemeldet | Bevor der Dialog zu einem Erstkontakt, einem neuen Serverschlüssel oder einer gewechselten Wurzel aufgeht, verlangt die App vom Server einen Nachweis mit der Anmeldung, die sie schon hat (`ServerProofClient`, `ServerProof`). Die Anfrage geht über eine eigene Verbindung, die nichts anderes trägt, folgt keiner Umleitung und endet nach sechs Sekunden; sie enthält einen Zufallswert und einen Hash, der das Token benennt, nie das Token oder den Hash, den der Server speichert. Ist der Nachweis gültig und nennt er genau den Schlüssel dieses Handshakes, werden Wurzel und Blatt gemerkt wie nach einem gescannten Code, und die Anfrage läuft weiter. Nennt er einen anderen Schlüssel, geht nichts hinaus, und der Dialog „Hier antwortet ein anderer Server“ lässt sich nicht bestätigen. In allen anderen Fällen (älterer Server, keine Antwort, ungültiger Nachweis, abgemeldet, laufende Kopplung) geht der Dialog auf wie oben beschrieben; dieselbe Frage wartet dann eine Minute, bis der Server wieder gefragt wird. Solange das Token nicht lesbar ist (gesperrt), scheitert die Verbindung ohne Frage. Nur unter einer öffentlich gültigen Kette, nie bei unbekannter oder Nutzer-CA und nie über einen eben gescannten Code hinweg. Ein Passkey bestätigt nicht: Er weist den Nutzer gegenüber dem Server aus, nicht den Server gegenüber dem Nutzer, und lässt sich weiterreichen. Wie der Server seinen Schlüssel ermittelt: `docs/SECURITY-DESIGN.md`, „The server proves itself“. |

Entschieden wird an einer Stelle: `decideTrust` (`security/TrustDecision.kt`) ist eine reine Funktion über die
Fakten eines Handshakes (Pin, Herkunft aus einem Code, Blatt-Pin, Art der Kette) und gibt `Trusted`,
`TrustedRecordingLeaf`, `Ask` (Frage an den Menschen) oder ohne Host `Refused` zurück; `PinTrust` sammelt nur
die Fakten und führt das Ergebnis aus. `TrustDecisionMatrixTest` prüft jede Zeile der Tabelle,
`CertificatePinTest` dieselben Wege über echtes TLS.

Die Dialoge zum Fingerabdruck erklären in einfachen Worten, was er ist und in
drei Schritten, wo er in der Webapp steht (Texte `cert_text_*`, `setup_qr_pin_type`).

Unter einer gepinnten eigenen CA gilt nur ein Blatt, das einen Server
ausweisen darf (EKU `serverAuth` oder gar keine EKU-Angabe).

Weil unter einer eigenen CA die Wurzel gepinnt wird und nicht das Blatt, übersteht
der Pin jede Erneuerung des Serverzertifikats. Unter einer öffentlichen CA soll der Reverse-Proxy seinen Schlüssel
beim Erneuern behalten (`Web-App/docs/ops/UPGRADE.md#schluessel-behalten`); dann fragt die regelmässige Erneuerung nicht. Ein neuer Schlüssel fragt, auch unter
einem schon gesehenen Zwischenzertifikat: Ein Angreifer mit kurzer Kontrolle über DNS
bekäme sonst still einen eigenen Schlüssel gepinnt. Ausnahme ist ein angekündigter
Schlüssel: Der Server nennt ihn mit `TLS_NEXT_SPKI` im Kopf `X-Tls-Next-Spki`, die App
merkt ihn sich nur über eine Verbindung mit dem gepinnten Blatt (`NextLeafAnnouncement.kt`)
und nimmt ihn später unter derselben öffentlichen Kette ohne Frage
(`TrustDecisionTableTest`, `NextLeafAnnouncementTest`). Die Frage beantwortet am einfachsten
der QR-Code im Menü unter dem Namen → Android-App → Server-Zertifikat der Webapp (Scan im Dialog). Betreiber
mit eigenem Proxy erneuern ebenfalls mit demselben Schlüssel (certbot `--reuse-key`,
`Web-App/docs/ops/COMPOSE.md`). Wechselt die Wurzel innerhalb einer Familie (ISRG Root X1 → X2, GTS R1 → R4
usw.), fragt sie nicht; die Familien stehen fest in `CA_FAMILIES`, nicht im frei
wählbaren `O=` des Subjekts. Das bleibt, weil der Blatt-Pin dahinter weiter den bekannten
Serverschlüssel verlangt: Ein Wurzelwechsel lässt keinen neuen Schlüssel durch, er erspart
nur die Frage, wenn die CA ihre Ketten umstellt. Andere Hosts prüft nur die System-CA-Liste.
Nutzerinstallierte CAs zählen nur, wenn der Nutzer das in den Einstellungen
ausdrücklich einschaltet.

**Links von aussen.** Geteilte Sammlungen öffnen sich über `brickinventory://share/{host}?h=…&fp=…`. Dieses
Schema kann jede andere App ebenfalls anmelden; verifizierte https-App-Links (`assetlinks.json`, `autoVerify`) gehen
nicht, weil jeder Betreiber seine eigene Domain hat und die App sie erst bei der Anmeldung erfährt, die Prüfung aber
die Domain im Manifest zur Bauzeit verlangt. Ein Link ist darum nie ein Vertrauensanker: `fp` ist nur ein Hinweis.
Er gilt ohne Zutun nur, wenn er auf eine System-Wurzel zeigt (deren Kette ohnehin öffentlich gültig sein muss) oder
dem schon gespeicherten Pin einer Freigabe dieses Hosts entspricht; sonst zeigt der Code-Schritt den Fingerabdruck,
sendet nichts und verlangt die letzten 32 Hex-Zeichen aus einer zweiten Quelle (`ShareRepository.pinPending`,
`foreignPinCounts`, `RedeemPinTest`). Bei einer lokalen Adresse zählt auch eine System-Wurzel erst abgetippt. Ein
unbekannter Host erscheint vorher als „Fremder Server“ und braucht ein ausdrückliches „Diesem Server vertrauen“
(`ForeignHostTest`). Abtippen statt eines blossen Bestätigungsdialogs, weil ein Tipp genau das ist, was ein
untergeschobener Link braucht. Einzelheiten: `docs/APP-LINKS.md`.

**Kein Widerruf unter eigenem Pin.** Unter einer gepinnten eigenen CA prüft die App
keinen Widerruf (`chainMatchesPin`, `isRevocationEnabled = false`): eine interne CA
veröffentlicht meist weder Sperrliste noch OCSP, und eine Abfrage verriete Dritten den
Server. Ein entwendeter Schlüssel der eigenen CA bleibt gültig, bis der Betreiber
eine neue Wurzel erzeugt und die Geräte neu koppeln (QR-Code scannen oder Fingerabdruck
abtippen); ein entwendetes Blatt, bis es abläuft. Unter einer
System-Wurzel gilt, was Android selbst prüft.

**Gerätegebundenes Token.** Nach jeder Anmeldung erzeugt die App einen eigenen Anfrageschlüssel im Keystore
(EC P-256, TEE, nicht exportierbar, ohne Nutzerauthentisierung) und hinterlegt ihn mit Key Attestation am Server
(`RequestBindingImpl`). Ab dann signiert der Wächter jede Anfrage mit Token in der Kopfzeile `X-Request-Proof`:
Methode, Pfad mit Abfrage, Zeit, Nonce, SHA-256 des gesendeten Rumpfs (auch Multipart) und des Tokens
(`network/util/RequestProof.kt`). Ein Token aus einer Sicherung oder einem Proxy-Protokoll nützt ohne den Schlüssel
nichts, auch nicht zum Tauschen. TEE statt StrongBox, weil jede Anfrage signiert wird; ohne Entsperr-Bedingung,
weil Ausgang, Widget und Preisalarm auch bei gesperrtem Gerät senden. Abmelden löscht den Schlüssel. Zugänge aus
älteren App-Fassungen bleiben ungebunden, bis zur nächsten Anmeldung (`docs/SECURITY-DESIGN.md`, „Gerätegebundene
App-Tokens“). Ohne Signatur geht nur eine Anfrage hinaus, wenn es keinen Schlüssel gibt: Wirft der vorhandene
Schlüssel (`SigningFailed`), bleibt die Anfrage auf dem Gerät. Ein unlesbarer oder ungültiger Schlüssel beendet
den Zugang mit derselben Antwort, die der Server gäbe (401 `request_proof_required`, `keyLost`), und die App bittet
um eine neue Anmeldung; ein beschäftigter Keystore zählt wie ein Netzfehler, der Ausgang versucht es später.
Ein Gerät ohne Key Attestation schickt seinen Schlüssel nur mit dessen eigenem Zertifikat; ob das genügt, entscheidet der
Betreiber (`REQUEST_KEY_WITHOUT_ATTESTATION`). Lehnt der Server endgültig ab (`attestation.permanent`), versucht es die App
nicht weiter, behält den Grund (`BindingState.REFUSED_*`) und nennt bei der Anmeldung, auf der Geräteseite und wenn der
Server den Zugang beendet die Einstellung, die hilft, statt zu einer neuen Anmeldung zu raten. Geprüft:
`RequestKeyBindingTest`, `SessionServiceStepsTest`.

**Schlüssel ohne Nutzerauthentisierung (bewusst).** Weder der Token-Schlüssel (`KeystoreTokenVault`) noch der
Anfrageschlüssel (`KeystoreRequestKey`) verlangt Fingerabdruck oder PIN je Benutzung: Ausgang, Widget, Preisalarm
und Abmeldeaufträge laufen ohne Nutzer im Hintergrund und müssen das Token lesen und jede Anfrage signieren. Eine
Authentisierung je Benutzung hiesse, dass nichts davon arbeitet, und ein Zeitfenster nach dem Entsperren schützte
gegen Code mit der UID der App nichts. Dagegen stehen: Der Token-Schlüssel arbeitet nur entsperrt
(`setUnlockedDeviceRequired`, Ausnahme ohne Displaysperre siehe unten), der Anfrageschlüssel ist nicht
exportierbar, ein kopiertes Token nützt ohne ihn nichts; dazu Rotation, 90 Tage Höchstdauer und Entwertung am
Server. Wer Code mit der UID der App ausführt, kann beide benutzen, aber nicht vom Gerät tragen.

**Logcat.** Die App schreibt nur über `core-resources/src/main/java/ch/brickinventoryapp/resources/log/AppLog.kt`, und das nur im
Debug-Build; dort zeigt der Netzmitschnitt Anfrage- und Statuszeile, nie Rümpfe,
und schwärzt `Authorization`, `Cookie` und `Set-Cookie`. R8 entfernt im Release
zusätzlich alle `android.util.Log`-Aufrufe (`proguard-rules.pro`).
Rohe Wege nach Logcat (`android.util.Log`, `println`, `System.out`/`System.err`,
`printStackTrace()`) findet die detekt-Regel `RawLog` ausserhalb der Hülle und der Tests.

## Daten auf dem Gerät

Was zum Konto gehört, liegt verschlüsselt mit einem Schlüssel aus dem Keystore
(`security/StoreKey.kt`, AES-GCM, je Zweck abgeleitet und an Dateiname und
Zweck gebunden). Der Ablageschlüssel ist wie das Token unter einem Keystore-Schlüssel
mit `setUnlockedDeviceRequired` umhüllt (`UnlockVault`, Alias
`brickinventory_ablage_entsperrt`): Ein Prozess, der bei gesperrtem Gerät neu startet,
liest weder Bestand noch Kaufpreise. Ein Schlüssel älterer Fassungen (Alias
`brickinventory_ablage`, ohne Bedingung) wird beim ersten Zugriff mit entsperrtem Gerät
umgeschlüsselt, derselbe Schlüssel, nichts geht verloren (`StoreUnlockedTest`);
danach wird der alte Alias gelöscht, beim Token ebenso `brickinventory_auth_token`.
Einen fehlenden alten Schlüssel legt die App nie neu an, der Altbestand gilt dann als
weg (`KeystoreLegacyStockTest`). Die Keystore-Geheimtexte tragen eine AAD (`a1:`); ältere
ohne bleiben lesbar und werden beim ersten Zugriff umgeschlüsselt. Gesperrt meldet eine
Ablage „gesperrt“ (IOException) statt „unlesbar“, damit niemand ihre Dateien löscht.
Der Ausgang liegt in derselben Datenbank: Senden braucht ohnehin das Token, und das
öffnet sich ebenfalls nur entsperrt; ein laufender Prozess hält beide im Speicher.

| Ablage | Wie |
| --- | --- |
| Bestand (Room) samt Kennzahlen und Katalog-Metadaten | SQLCipher |
| Widget-Zahlen | `TrustCipher.encryptDetail` (Schlüssel der Angaben, nur entsperrt; `WidgetPrefs.setWidgetStatus`) |
| Vorschau-Ablage `files/vorschau/` | `StoreCipher`; Klartext älterer Fassungen wird verworfen |
| Bild-Zwischenspeicher `cache/image_http_cache` | OkHttp-Cache auf `EncryptedFileSystem`; Coil hat keinen eigenen Plattencache mehr, ein Klartext-Rest älterer Fassungen fällt beim Start weg |
| Gutschein-PDF (Nummer, PIN) | nie auf der Platte: in den Speicher geladen, gerendert aus einem memfd, der mit dem Betrachter oder dem Prozess vergeht |
| Bauanleitungen `cache/anleitung_*.bin` (höchstens 500 MB) | `EncryptedFileSystem` (Zweck `anleitungen`, an den Dateinamen gebunden, Endmarker); angezeigt aus einem Bereich ohne Namen (siehe unten); beim Abmelden gelöscht, Klartext älterer Fassungen (`pdfview_*`) beim Start |
| Gast-Zugänge geteilter Sammlungen (`shared_prefs/guest_shares.xml`) | ein Geheimtext unter eigenem Keystore-Schlüssel `brickinventory_share_guest` (entsperrt, `GuestVault`), getrennt vom Konto-Token: Gast-Token, Server, `fp`, SHA-256 des Links, Name der teilenden Person, Bereiche, Ablaufdatum. Die geteilten Listen und Bilder liegen nie auf der Platte, nur im Speicher (`ShareRepositoryTest`). Je Freigabe ein eigener Signierschlüssel im Keystore (`guest_request_<id>`, `GuestKeys`, ohne Attestierung): sein öffentlicher Teil geht beim Bestätigen als `request_key` an den Server, jede Gastanfrage trägt `X-Request-Proof` (`GuestProof`); ein kopierter Gast-Token öffnet nichts. Weg mit „Entfernen“ (`GuestBindingTest`) |
| Teileliste-PDF `files/pdf/teileliste.bin` | AES-GCM (Ablageschlüssel, Zweck „teileliste“); die Ziel-App liest über den nicht exportierten `PartListsProvider` aus dem Speicher (Proxy-Deskriptor), nie Klartext auf der Platte; nach 30 Minuten gelöscht (WorkManager, dazu beim Start und beim Abmelden); danach und beim Abmelden entzieht die App jedes Leserecht auf die Uri (`revokeUriPermission`) |

**Anleitungen anzeigen:** `PdfRenderer` braucht einen Deskriptor, in dem er
springt. Bis 64 MB entschlüsselt der Betrachter in einen memfd; darüber
(Anleitungen haben bis 300 MB) in eine Datei unter `cache/anleitung_anzeige/`,
deren Name gelöscht wird, bevor das erste Byte Klartext hineinkommt. Ein
memfd dieser Grösse belegte den Arbeitsspeicher der App und machte sie zum
ersten Opfer des Low-Memory-Killers. Der Klartext ist dann nur über den
offenen Deskriptor erreichbar, also für den, der ohnehin im Prozess der App
steckt; er vergeht mit dem Betrachter oder dem Prozess. Drucken und
Herunterladen gibt es nur für Anleitungen, nicht für Gutscheine (der
Druckdialog kann „Als PDF speichern“).

**Abmelden:** Zuerst geht das Token, dann werden laufende PDF-Exporte und Import-Beobachter beendet (`SessionWork`), damit
keiner eine Datei oder Meldung zurückbringt; Token, Bestand samt Kennzahlen und Ausgang, Vorschauen, beide
Bildcaches, PDFs, Widget-Zahlen, Absturzberichte und alle Meldungen der App sind danach
weg, die Marke des Preisalarms ebenfalls. Zuletzt erneuert `StoreKey` den
Schlüssel (Datei und Keystore-Alias neu): Was mit dem alten verschlüsselt war, auch
gelöschte Reste auf dem Flash, ist nicht mehr lesbar. `LogoutCleansEverythingTest`
prüft das ausgeführt. Gast-Zugänge geteilter Sammlungen gehören nicht zum Konto und haben
einen eigenen Schlüssel; öffnen sie sich aber ohne Anmeldung, sähe die nächste Person am
Gerät fremde Sammlungen. Darum bietet die Abmeldung „Auch „Mit mir geteilt“ entfernen“ an,
standardmässig an. Die Wahl geht als `GuestShares` bis in die Abmeldung; dort ist das Entfernen
ein eigener Schritt (`GuestSharesStep`, `CleanupOrder.GUEST_SHARES` direkt nach dem Sitzungsende),
den `DevicesCleanup` wie jeden anderen erzwingt: Jeder Zugang beendet seine Gastsitzung am Server,
danach wird die Ablage ganz geleert, auch unlesbare Einträge und die bestätigten fremden Server
(`ShareRepositoryImpl.removeAll`). Wer sie behalten will, wählt die Option ab. Löschen des Kontos
entfernt sie immer. Andere Abmeldungen (Ablauf der Sitzung, Passwortwechsel, Serverwechsel) behalten
sie. Entfernen in „Mit mir geteilt“ tut dasselbe für einen Zugang.

**Token und Ablagen unter `setUnlockedDeviceRequired`** (`UnlockVault`): Preisalarm,
Widget und Ausgang arbeiten im Hintergrund nur in einem Prozess, der seit dem letzten
Entsperren läuft; ein bei gesperrtem Gerät neu gestarteter wartet bis zum Entsperren
(`readToken`, Rückzug von WorkManager). Abgefedert ist der Rest durch die Rotation mit
Wiederverwendungserkennung am Server und die harte Höchstdauer von 90 Tagen.

**Ausnahme ohne Displaysperre:** Android 12–14 verweigert `setUnlockedDeviceRequired`
auf einem Gerät ohne Displaysperre („System error“). Dort erzeugt `KeystoreTokenVault`
den Schlüssel ohne diese Bedingung; sonst könnte sich niemand ohne Sperre anmelden. Ein
solches Gerät ist nie gesperrt, die Bedingung schützte dort also nichts, doch der Token
liegt damit unter einem schwächeren Schlüssel. Die Einstellungen (App-Sperre) sagen das
auf einem Gerät ohne Sperre. Wird später eine Sperre eingerichtet, schreibt die App unter
dem strengen Alias (Endung `_sperre`) neu. Mit Displaysperre bleibt ein Fehler ein Fehler.

**Pins und Nutzer-CA-Schalter verschlüsselt:** Sie liegen in einer eigenen Datei `trust_state.xml`, getrennt
von Design und Widget (`design_spiegel.xml`, wo ältere Fassungen sie hielten; der erste Zugriff verschiebt sie
unverändert, das Siegel bleibt gültig, `TrustSealTest`), als `TrustCipher` (AES-GCM, an den Namen des Eintrags gebunden) unter einem
eigenen Ablageschlüssel (`vertrauen.schluessel`), den das Abmelden nicht erneuert:
Ein Pin gehört zum Server, nicht zum Konto. Was sich nicht entschlüsseln lässt,
gilt als „kein Pin“ bzw. „Schalter aus“; der Nutzer bestätigt dann neu. Klartext
älterer Fassungen wird einmal übernommen und gelöscht, später auftauchender nur
gelöscht (`TrustEncryptedTest`). Wer Code mit der UID der App ausführt,
kann den Keystore weiterhin benutzen wie die App.

**Siegel über Pins und Schalter:** Der Schlüssel von `vertrauen.schluessel` arbeitet auch gesperrt, weil jede
TLS-Verbindung (auch ein Widerruf im Hintergrund) die Pins fragt. Damit niemand, der nur diesen Schlüssel nutzen kann,
einen eigenen Pin oder „Nutzer-CAs an“ unterschiebt, trägt die ganze Menge der Vertrauenseinträge ein HMAC
(`vertrauen_siegel`, `TrustCipher.seal`) unter einem Schlüssel aus `angaben.schluessel`, der nur entsperrt arbeitet.
`DeviceTrust` prüft es beim ersten entsperrten Zugriff des Prozesses und vor jedem Schreiben; passt es nicht oder
fehlt es, fallen alle Pins und der Schalter weg, und der Nutzer bestätigt den Server neu (Zertifikatsfrage). Gesperrt
gelten die Einträge bis dahin ungeprüft: TLS kann nicht auf das Entsperren warten. Was die App gesperrt selbst merkt
(den Schlüssel eines angekündigten Zertifikats, eine neue Ankündigung), kann sie nicht versiegeln; es bleibt im
Speicher, gilt dort und wird beim ersten entsperrten Zugriff desselben Prozesses mit Siegel geschrieben. Endet der
Prozess vorher, merkt es die nächste Verbindung erneut. Ohne Siegel geschrieben würde es beim nächsten entsperrten
Start alle Pins kosten. Einträge und Siegel gehen in einem Schreibvorgang in die Datei. Ist das Siegel gebrochen,
fällt auch das im Speicher Gehaltene weg: Es kann über eine Verbindung gekommen sein, die nur ein untergeschobener
Pin durchliess. Eine Installation aus der Zeit vor dem
Siegel bestätigt ihren Server deshalb einmal neu; eine stille Übernahme liesse sich durch Löschen des Siegels
erzwingen (`TrustSealTest`).

**Absturzberichte im Klartext, ohne Meldungstexte:** `CrashRecorder` schreibt die letzten drei
Abstürze nach `noBackupFilesDir/crashes`, damit jemand ohne adb einen Bericht lesen und selbst
teilen kann. Der Handler läuft vor Hilt und vor dem Keystore; ein Absturz genau dort soll
noch aufgezeichnet werden, deshalb keine Verschlüsselung mit `StoreCipher`. Dafür enthält
der Bericht nur Klassen und Aufrufstellen, keine Texte der Ausnahmen (sie können Serverantworten,
Namen oder Setnummern tragen), und das Abmelden löscht ihn (`CrashRecorderTest`,
`LogoutCleansEverythingTest`). Von einem ANR behält er nur die Kopfzeilen der Threads und die Aufrufstellen
der eigenen Pakete (`ch.brickinventoryapp.`); Gerätekennung, Speicherangaben und fremde Frames fallen weg
(`CrashRecorder.ownFramesOnly`).

**Kein Selbst-Update:** Die App kommt über Google Play, das sie aktualisiert, oder als freie Fassung ohne
Google-Dienste aus dem GitHub-Release (`BrickInventory-foss-<Fassung>.apk`, mit eigenem Schlüssel signiert). Die
freie Fassung meldet keine neue Version und sagt das in ihren Einstellungen: Wer sie von Hand installiert, muss dort selbst nach Updates schauen, auch
nach Sicherheitskorrekturen, oder das einem Werkzeug wie Obtainium überlassen (F-Droid, sobald sie dort steht).
Sie lädt und installiert selbst keine APK und verlangt `REQUEST_INSTALL_PACKAGES`
nicht (`LibraryComponentsTest`, `tools/manifest-permissions.txt`).

## Manipulationsschutz (MASVS-RESILIENCE)

Bewusst keine Root-, Debugger-, Hook- oder Play-Integrity-Prüfung. Die App ist
quelloffen und selbst gehostet; wer sie auf seinem Gerät untersucht, ist in der
Regel ihr Besitzer. Solche Prüfungen lassen sich mit Frida oder Magisk umgehen
und sperren Nutzer eigener ROMs aus, ohne die Daten zu schützen. Was sie
schützen soll, liegt an anderer Stelle: Der Server prüft jeden Zugriff,
lokale Ablagen sind verschlüsselt, Updates kommen signiert über Google Play. MASVS-R wird nicht angestrebt; die Geräteintegrität, die
für heikle Schritte zählt (gesperrter Bootloader, verifizierter Start, echte
App), prüft der Server über die Key Attestation des Geräteschlüssels
(`docs/SECURITY-DESIGN.md`, „Android: resilience“).

**Kein Play Integrity, auch unter Play:** Die App kommt über Google Play, aber ein
Integritätsurteil prüft nur, wer den Schlüssel des Google-Cloud-Projekts hinter dem Play-Konto
hat; der selbst betriebene Server jedes Betreibers hat ihn nicht. Geräte ohne Google-Dienste
(GrapheneOS, /e/) wären ausgesperrt, und jeder Aufruf gäbe Google Gerätesignale. Schützen
würde es nichts, was der Server nicht ohnehin prüft (Rechte je Anfrage, Key Attestation).
Begründung und Stand: `docs/SECURITY-DESIGN.md`, „Android: resilience“.

**App-Sperre:** ein Sichtschutz der Oberfläche, keine Verschlüsselung. Sie
verdeckt die App nach der gewählten Zeit im Hintergrund; Hintergrundarbeit läuft
weiter, die Daten schützt der Keystore (siehe „Daten auf dem Gerät“). Ohne strenge Sperre hängt kein
Schlüssel an ihr: Token, Ablage und Datenbank öffnen sich mit der
Displaysperre des Geräts (`setUnlockedDeviceRequired`). Wer das entsperrte Gerät
in der Hand hat, sieht hinter der App-Sperre nichts, doch Code mit der UID der App
liest die Daten trotzdem; ohne Displaysperre schützt nur noch die Oberfläche. Das
Widget verdeckt seine Beträge, sobald die Sperre greifen kann
(`AppLock.hiddenWidget`). Entsperrt nur eine Signatur des eigenen Keystore-Schlüssels
(Biometrie oder Displaysperre, `CryptoObject`); der Zustand auf der Platte trägt ein
HMAC-Siegel aus dem Keystore (`AppLockStore`). Wer die Datei auf „entsperrt“ oder „aus“
ändert, bricht das Siegel, und die App startet gesperrt. Endet der Prozess, während die App vorne ist, ohne
vorher in den Hintergrund zu gehen, sperrt der nächste Start ebenfalls: Es gibt keine Zeit, von der aus gezählt würde.

**App-PIN (Geräte ohne Displaysperre):** Ein aus der PIN abgeleiteter Schlüssel umhüllt den Ablage-Schlüssel ein
zweites Mal (`AppPin`, `PinVault`). Ab dem dritten Fehlversuch wartet der nächste; die Wartezeit läuft nach der
monotonen Uhr und beginnt mit dem Gerät neu, die Uhr vorzustellen überspringt also nichts. Nach dem zehnten
öffnet keine PIN mehr: Die App erneuert den Ablage-Schlüssel, legt die Entwertung des Tokens in die Warteschlange, löscht das
Token, ohne auf den Server zu warten, räumt den Rest auf und entfernt zuletzt die PIN (`AppPinSwitch`). Endet der
Prozess dazwischen, bleibt die App gesperrt, und der nächste Start macht fertig (`AppPinSwitchTest`). Solange die
PIN fällig ist, verdeckt das Widget seine Beträge (`hiddenByLock`).

**Strenge Sperre (neu installiert mit Displaysperre: an):** Einstellungen → „Auch die Daten sperren“. Der
Ablage-Schlüssel (SQLCipher-Bestand, verschlüsselte Dateien) liegt dann zusätzlich unter einem
Keystore-Schlüssel mit `setUserAuthenticationRequired(true)` und
`setUserAuthenticationParameters(60 s, BIOMETRIC_STRONG or DEVICE_CREDENTIAL)` (`StrictLock`,
`StrictVault`, Präfix `s1:` in `ablage.schluessel`). Folgen:

- Geht die App in den Hintergrund, verwirft sie die Schlüssel im Speicher und schliesst die Datenbank
  (`LockWipe`). Wieder öffnen geht nur innerhalb von 60 s nach einer Authentisierung (App-Sperre oder
  Entsperren des Geräts); sonst sperrt die App beim Zurückkommen sofort (`AppLock.lockNow`).
- Ausgang (`OutboxWorker`) und Widget warten mit `Result.retry()`: `DeviceLock` meldet „gesperrt“, solange
  der strenge Schlüssel nichts freigibt; die Datenbank wirft `StockLocked`, Flows warten auf das Tor.
  Der Preisalarm braucht nur das Token und läuft weiter.
- Nach einem neuen Fingerabdruck oder Gesicht öffnet einmal nur die Displaysperre die App-Sperre, die strengen
  Daten und die Schritt-Bestätigung; danach zählt auch der neue Finger. Von selbst tut der Keystore das nicht:
  `setInvalidatedByBiometricEnrollment` wirkt nicht bei einem Schlüssel, der auch die Displaysperre annimmt, und das
  tun diese alle. Ein eigener Schlüssel, den nur Biometrie öffnen könnte (`BiometricEnrollment`, sonst nie benutzt),
  verfällt mit der Erfassung, und bis jemand mit der Displaysperre bestätigt, hält `WatchedKey` den
  strengen Schlüssel zu (nichts geht verloren) und die Abfragen bieten keine Biometrie an (`WatchedUnlockKey`,
  `BiometricScreenLock`). Restrisiko: Das entscheidet die App, nicht der Keystore, und wer die Displaysperre kennt,
  kann den Finger bestätigen. Es zeigt dem Besitzer, dass einer dazukam. Die erste Prüfung nach Installation
  oder Update nimmt die Erfassung dieses Moments als gegeben.
- Wird die Displaysperre entfernt, geht der strenge Schlüssel mit: Ablage und noch nicht gesendeter Ausgang gelten
  als weg; `StrictLock` erzeugt einen neuen Schlüssel, die App lädt die Sammlung neu vom Server.
- Ein- und Ausschalten fragen Fingerabdruck oder Displaysperre und schlüsseln nur den Ablage-Schlüssel
  um (`StoreKey.rewrap`); die Datenbank wird nicht neu verschlüsselt. Misslingt das, bleibt der alte Modus.
- Das Löschen der Moduldatei schwächt nichts: Eine `s1:`-Hülle lässt sich nur mit Authentisierung öffnen.
- Standard (`StrictLock.settleDefault`, einmal je Installation, bevor der Ablage-Schlüssel entsteht): Neu
  installiert mit Displaysperre und noch ohne `ablage.schluessel` startet die App streng; es gibt nichts
  umzuschlüsseln, also braucht es dafür keine Authentisierung. Eine bestehende Installation behält ihre Wahl
  und bekommt einmal das Angebot als Dialog (`StrictModeOffer`); beide Antworten gelten für immer
  (`strict_lock_choice`). Ohne Displaysperre fällt keine Entscheidung, bis es eine gibt.

Ohne strenge Sperre gilt der Absatz oben: Die App-Sperre schützt die Anzeige, die Displaysperre die Daten.

**Gerätesperre:** Geht der Bildschirm bei gesicherter Displaysperre aus, verwirft die App
ihre Verweise auf den Schlüssel der lokalen Ablagen, das Token, die entschlüsselten
Gast-Zugänge und die Bilder geteilter Sammlungen (`LockWipe`) und schliesst die
SQLCipher-Datenbank, sobald keine Operation läuft. Alles kommt erst nach dem Entsperren
wieder aus dem Keystore. Anfragen in dieser Zeit scheitern wie ohne Netz und werden
nachgeholt, statt ohne Token zu gehen. Grenze: Verworfen werden Verweise, nicht der
Speicher selbst. Byte-Arrays mit Schlüsseln werden genullt, wo die App sie selbst hält
(`StoreKey`, Datenbankschlüssel); Token und andere Texte sind in Java unveränderliche
Strings und bleiben im Heap, bis die Speicherbereinigung ihn überschreibt. Wer den
Arbeitsspeicher eines gesperrten Geräts ausliest, kann sie also noch finden.

**Anmeldung:** Kein Token gilt ohne Ende. `never_expires` heisst nur noch „dauerhaft bis zur
Höchstdauer“ (Server: `TOKEN_MAX_DAYS`, Standard 90 Tage; der Tausch verlängert nicht), und die
App meldet sich nach 90 Tagen auch selbst ab. Eine Woche vor dem Ende (das kürzere aus den 90 Tagen
und `hard_expires_at` in `token_info` aus `/auth/me`) bittet sie um eine neue Anmeldung; ein 401 danach
meldet „Sitzung abgelaufen — bitte erneut anmelden“. Das Anmeldedatum liegt verschlüsselt und an das Token gebunden
(`TokenStore.SIGNED_IN_SECRET`): Ein gelöschtes oder verändertes Datum gilt als abgelaufen.

R8 verkleinert und benennt um. Die eigenen Keep-Regeln (`app/proguard-rules.pro`)
halten nur, was über Reflexion oder das Framework erreicht wird: bei Workern
Konstruktor und `doWork()` und Rooms Datenbank-Konstruktoren. Die API-Modelle
werden umbenannt, aber nie entfernt: Retrofit braucht die Klasse der Antwort auch
dort, wo niemand ihre Felder liest. Ihre Serializer hält die Regel von
kotlinx.serialization, und `tools/apk-check.py` prüft am fertigen APK, dass
`contract.SetItem` nicht mehr unter seinem Namen steht und jeder Serveraufruf
seinen Antworttyp noch kennt.

**PDFs im isolierten Prozess:** `PdfRenderer` (pdfium) läuft nur in
`ui/pdf/PdfRenderService`, einem Dienst mit `isolatedProcess`: ohne
Berechtigungen, Dateien, Token und Ablageschlüssel. Er bekommt den Deskriptor
nur lesend (memfd versiegelt, Datei `O_RDONLY`) und schreibt Pixel in einen
`SharedMemory`, dessen Grösse der Hauptprozess aus eigenen Massen festlegt;
das Bitmap baut der Hauptprozess selbst. Seitenzahl und Seitenkanten aus dem
Renderer gelten als fremd und werden begrenzt (`PdfPage.kt`). Anleitungen
stammen inhaltlich von Dritten; eine pdfium-Lücke träfe so nur den leeren
Render-Prozess und reichte nicht über ein Bitmap-Parcel zurück.

**TOTP-Geheimnis an die Authenticator-App:** immer über die Systemauswahl
(`openWithSelection`), nur `otpauth://totp|hotp`. Eine fremde App bekommt das
Geheimnis nur, wenn man sie dort auswählt.
