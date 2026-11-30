# BrickInventory Manager Android App

Kotlin + Jetpack Compose App für den BrickInventory Manager Server.

## Voraussetzungen
- **JDK 17** (JDK 21 funktioniert ebenfalls) — `java -version` muss 17 oder
  höher melden
- **Android SDK** mit Plattform **37** (`compileSdk = targetSdk = 37`,
  `minSdk = 30`, siehe `build-logic/…/Sdk.kt`); die passenden Build-Tools holt
  AGP beim ersten Bau selbst, sobald die SDK-Lizenzen angenommen sind
- Android Studio in einer Fassung, die **AGP 9.4** versteht — nur nötig, wenn
  in der IDE gearbeitet wird; auf der Kommandozeile reichen JDK und SDK
- Gradle muss **nicht** installiert sein: der mitgelieferte Wrapper holt
  Gradle 9.9.2 selbst (siehe *Gradle-Wrapper* weiter unten)
- BrickInventory Manager Server läuft und ist erreichbar

## Öffnen in Android Studio
1. Android Studio öffnen
2. "Open" → diesen Ordner (`Android-App/`) wählen
3. Warten bis Gradle sync abgeschlossen ist
4. App starten (▶)

## Bauen auf der Kommandozeile

Alle Befehle laufen **in diesem Ordner** (`Android-App/`) — das Wurzelverzeichnis
des Repositories enthält kein Gradle-Projekt, dort liegt daneben noch `Web-App/`.

Zuerst muss Gradle das Android SDK finden. Entweder über die Umgebung:

```bash
export ANDROID_HOME=$HOME/Android/Sdk      # Linux
# export ANDROID_HOME=$HOME/Library/Android/sdk   # macOS
```

… oder über eine `local.properties` (rechnerspezifisch, steht deshalb in
`.gitignore`):

```bash
cp local.properties.example local.properties   # danach sdk.dir anpassen
```

Ohne Android Studio lässt sich das SDK mit den
[Command-line Tools](https://developer.android.com/studio#command-line-tools-only)
einrichten:

```bash
sdkmanager --install "platform-tools" "platforms;android-37"
sdkmanager --licenses
```

Danach:

| Befehl | Ergebnis |
| --- | --- |
| `./gradlew testDebugUnitTest :core-model:test` | JVM-Unit-Tests aller Module (core-model ist reines Kotlin und hat `test`), Bericht je Modul unter `*/build/reports/tests/` |
| `./gradlew assembleDebug` | `app/build/outputs/apk/debug/app-debug.apk` — mit dem Debug-Schlüssel signiert, als eigenes Paket `ch.brickinventoryapp.debug` neben der Release-App installierbar |
| `./gradlew assembleRelease` | `app/build/outputs/apk/release/BrickInventory.apk` — minifiziert; signiert nur, wenn die Schlüsselwerte gesetzt sind (siehe unten) |
| `./gradlew lintRelease` | `app/build/reports/lint-results-release.html` |
| `./gradlew resolveLockedClasspaths --write-locks` | erneuert die `gradle.lockfile` je Modul nach einer Änderung an Abhängigkeiten; ohne das bricht der Bau ab, sobald sich eine Fassung ändert |
| `./gradlew detekt` | Kotlin-Prüfung je Modul, Funde unter `*/build/reports/detekt/detekt.txt`; rot bei jedem Fund |
| `./gradlew ktlintCheck` / `ktlintFormat` | Nur die ktlint-Regeln (detekt-formatting, Einstellungen aus `detekt.yml`): prüfen bzw. umschreiben; `detekt` prüft sie ohnehin mit |
| `./gradlew installDebug` | baut und installiert auf dem angeschlossenen Gerät (`adb devices`) |
| `./gradlew clean` | löscht `app/build/` |

Unter Windows `gradlew.bat` statt `./gradlew` verwenden.

### Ob die Release-APK signiert ist, hängt an der Umgebung

`assembleRelease` signiert, **wenn** die vier Werte gesetzt sind
(`BRICK_KEYSTORE_PFAD`, `BRICK_KEYSTORE_PASSWORT`, `BRICK_KEY_ALIAS`,
`BRICK_KEY_PASSWORT`) — als Umgebungsvariable oder als Gradle-Property in
`~/.gradle/gradle.properties`. Fehlen sie, entsteht wie bisher ein
**unsigniertes** APK, das Android nicht installiert; der Bau scheitert
deswegen aber nicht.

Wie der Schlüsselspeicher erzeugt und hinterlegt wird, steht weiter unten
unter *Release signieren*.

### Erster Lauf dauert lange

Der Wrapper lädt beim ersten Aufruf Gradle 9.9.2 (~140 MB), danach ziehen AGP,
Kotlin, KSP und die Abhängigkeiten nochmals einige hundert MB. Das passiert
einmal pro Rechner; Gradle legt alles unter `~/.gradle/` ab.

Benötigte Hosts — hinter einem restriktiven Proxy müssen diese erreichbar sein:

- `services.gradle.org` (die Gradle-Distribution)
- `dl.google.com` / `maven.google.com` (AGP, AndroidX, ML Kit, das SDK selbst)
- `repo1.maven.org` (Kotlin, Retrofit, OkHttp, Coil, Hilt)
- `plugins.gradle.org` (Plugin-Auflösung)

### Continuous Integration

`.github/workflows/android.yml` im Wurzelverzeichnis des Repositories läuft auf
jedem Push, der `Android-App/` berührt. Der Job `build` macht nacheinander:

1. Wrapper und Gradle-Prüfsumme prüfen
2. `testDebugUnitTest :core-model:test` samt Bildschirmfotos (`verifyRoborazziDebug`,
   ohne eingecheckte Referenzen `recordRoborazziDebug`)
3. Testabdeckung über alle Module (Kover: `koverXmlReportApp koverVerifyApp`, Untergrenze
   `COVERAGE_MIN` in `build.gradle.kts`; sie darf steigen, nie sinken), dann Room-Schema eingecheckt?
4. `assembleRelease bundleRelease`, danach `:app:lintRelease`
5. Warnungen der Test- und Release-Übersetzung zählen (`tools/warnings-limit.txt`)
   und Lint-Befunde zählen (`tools/lint-limit.txt`)
6. `detekt` gegen `config/detekt/baseline.xml`
7. Rückstand der Abhängigkeiten melden (`tools/versions-check.py`)

Daneben misst der Job `counter-checks` die Patches unter `counter-checks/`: auf einem
Push nur die betroffenen, nachts und von Hand alle. Die Test- und Lint-Berichte
hängen als Artefakt am Lauf (auch bei rotem Lauf — gerade dann werden sie gebraucht).

Die APK **nicht**: Sie wird als Anhang an der Release ihres Etiketts abgelegt;
der feste Link folgt immer der als „Latest“ markierten —

<https://github.com/addict85/BrickInventory/releases/latest/download/BrickInventory.apk>

Bis zum 2.11.2026 lag sie im Release `apk-neuste`. Seit *Immutable releases*
lässt sich dort kein Anhang mehr ersetzen; `apk-neuste` ist eingefroren. Ab dem
ersten Etikett nach `android-v2026.11.12.1` gilt der Link oben (diese Release
selbst trägt nur `BrickInventory-<versionCode>.apk`). Eine vorher installierte
App fragt weiter bei `apk-neuste` und braucht das Update **einmal von Hand**.

Der Grund steht ausführlich im Workflow: GitHub packt **jedes** Artefakt in ein
Zip, auch eine einzelne Datei, und es gibt dagegen keinen Schalter (»There is
currently no way to download artifacts in a format other than a Zip«, Anleitung
von `actions/upload-artifact`). Ein Release-Anhang wird roh ausgeliefert,
braucht kein GitHub-Konto und verfällt nicht nach 90 Tagen. Angelegt wird eine
Release **nur** aus einem Etikett `android-v…`, dessen Commit auf `main` liegt — nicht
aus Zweigen, Pull-Requests oder jedem Push auf `main`.

**Veröffentlichen:** auf dem gewünschten Stand von `main`

```
git tag android-v2026.11.03 origin/main
git push origin android-v2026.11.03
```

Der Lauf zum Etikett baut und probesigniert; danach startet
`android-release.yml` **aus `main`**, signiert (nach Freigabe in den Environments
`release` und `release-beschreibung`), prüft, bescheinigt die Herkunft des APK
und ersetzt den Anhang. Was dafür in GitHub eingestellt sein muss, steht in
`docs/ANDROID-RELEASE.md`.
Prüfen lässt sich die Herkunft mit
`gh attestation verify BrickInventory.apk --repo addict85/BrickInventory`.

Signiert wird in `android-signing.yml` (Job *APK signieren*), der nur das
unsignierte APK aus dem Baulauf bekommt, geprüft gegen dessen Prüfsummen, und
keinen Projektcode ausführt (kein Checkout, kein Gradle; `zipalign`/`apksigner`
aus dem SDK des Runners). Echt signiert nur `android-release.yml`, das immer in
der Fassung von `main` läuft: Die Environments `release` und
`release-beschreibung` lassen nur den Zweig `main` zu, ein Etikett mit eigenem
Workflow bekommt keinen Schlüssel. Vorher prüft `android-release.yml`, dass das
Etikett auf `main` liegt. Die vier Secrets `KEYSTORE_BASE64`,
`KEYSTORE_PASSWORT`, `KEY_ALIAS` und `KEY_PASSWORT` liegen in `release`, der
Beschreibungsschlüssel (verschlüsselt, mit `BESCHREIBUNG_PASS`) in
`release-beschreibung`. Danach prüft *APK prüfen* das signierte APK (R8,
16-KB-Ausrichtung), erst dann veröffentlicht `release` — erneut nach Freigabe.
Siehe *Release signieren* und `docs/ANDROID-RELEASE.md`.

## Erster Start
1. In der Webapp unter Einstellungen den QR-Code für die Android App erzeugen
   und in der App scannen — oder die https-Adresse des Servers von Hand
   eintragen, z. B. `https://brick.fritz.box`.
2. Bei Eingabe von Hand: den Fingerabdruck bestätigen (siehe unten), dann mit
   Benutzername und Passwort anmelden.

## Funktionen
- **Galerie** – Sets anzeigen, suchen, hinzufügen, löschen
- **Teile** – Alle Teile mit Bild, Farbe, Anzahl (paginiert)
- **Finanzen** – Portfolio-Wert mit BrickLink-Preisen

## API
Die App kommuniziert ausschliesslich über `/api/v2/` mit Bearer-Token-Authentifizierung.
Token-Verwaltung erfolgt über das Web-Interface unter Einstellungen → Mobile API.

## Datenschutz: mit wem die App spricht

- **Dein Server** — alles, was zum Konto gehört. Auch Bilder kommen nur über seinen
  Proxy; der Bild-Client lässt keine Anfrage an ein CDN durch (`network/util/ImageHosts.kt`).
- **Google Play-Dienste** — Barcode-Scan (ML Kit, nachgeladen) und Passkeys
  (Credential Manager). Barcode-Scan und Texterkennung laufen auf dem Gerät. Den Weg,
  über den ML Kit Nutzungsstatistiken an Google meldet (datatransport, Backend `cct`
  zu `firebaselogging.googleapis.com`), nimmt das App-Manifest heraus; die Prüfung
  des fertigen APK (`tools/manifest-check.py`) ist rot, sobald er wieder drin ist.
  Was die Play-Dienste in ihrem eigenen Prozess senden, regelt Google.
- **Browser-Ziele** (BrickLink, Hersteller-Anleitungen) — nur auf Tipp.

Dieselbe Liste zeigt die App unter Einstellungen → Datenschutz.

## Sicherheit im Netz

**Nur https.** Die Release-App sendet nichts unverschlüsselt. Zwei Linien:
der Wächter (`network/di/ServerGuard.kt`) bricht jede http-Anfrage vor dem Netz ab,
und die Network-Security-Config (`app/src/main/res/xml/`) verbietet Klartext
für alle Hosts. Nur der Debug-Build darf http zu `localhost`, `127.0.0.1` und
`10.0.2.2` (Emulator), festgelegt in `app/src/debug/res/xml/` und
`NetworkPolicy.ENTWICKLUNGS_HOSTS`. Eine noch gespeicherte `http://`-Adresse
führt beim Start in die Einrichtung mit einer Anleitung (QR neu scannen oder
https-Adresse eintragen).

**Wem die App beim eigenen Server vertraut** (`security/ServerTrust.kt`):

| Weg | Was passiert |
| --- | --- |
| QR-Code mit `fp` | Der Fingerabdruck (SHA-256 des öffentlichen Schlüssels der Caddy-Wurzel) gilt schon für die erste Anfrage, gespeichert wird er erst nach gelungener Anmeldung. Ein Code kann von jedem stammen: Ohne Abtippen gilt er nur, wenn er auf eine System-Wurzel zeigt (deren Kette ohnehin öffentlich gültig sein muss) oder dem schon bestätigten Pin entspricht. Sonst verlangt der Dialog die letzten 24 Zeichen aus der Webapp (Einstellungen → Server-Zertifikat), beim ersten Einrichten wie bei einem abweichenden Pin. |
| QR-Code mit `leaf` | Neuere Webapps nennen zusätzlich den Schlüssel des Server-Zertifikats. Solange der Code gehalten wird, muss der Server genau diesen Schlüssel zeigen, sonst geht nichts hinaus und der Dialog „Der Server passt nicht zum QR-Code“ lässt sich nicht bestätigen. Passt er, läuft der erste Kontakt wie ohne das Feld. Codes ohne `leaf` (ältere Server) und unbekannte Felder liest die App wie bisher. |
| Adresse von Hand | Beim ersten Kontakt bricht der Handshake ab, bevor etwas gesendet wird. Ein Dialog zeigt den Fingerabdruck in derselben Schreibweise wie die Webapp unter Einstellungen → Server-Zertifikat (`AB:CD:…`): bei einer Kette, die das System kennt (öffentliche CA), den der Wurzel aus dem System-Speicher, sonst den des obersten Zertifikats der Kette. Gespeichert wird er erst, wenn der Fingerabdruck abgeschrieben ist (Zertifikatdetails des Browsers am Rechner, oberstes Zertifikat) oder der Zertifikat-QR-Code passt — auf allen Android-Versionen: Dass das System Certificate Transparency auch auf dem eigenen TrustManager-Pfad der App durchsetzt, ist nicht belegt, ein Tipp genügt darum nie. |
| Zertifikat später anders | Passt keine Kette mehr zum gespeicherten Fingerabdruck, geht nichts hinaus. Der Dialog zeigt den bisherigen und den neuen Fingerabdruck; übernommen wird nur, wenn man mindestens die letzten 24 Zeichen des neuen aus einer zweiten Quelle abschreibt (Webapp oder Zertifikatdetails des Browsers) — oder per neuem QR-Code. |
| Neuer Serverschlüssel unter öffentlicher CA | Ist eine System-Wurzel gepinnt, merkt sich die App zusätzlich den Schlüssel des Blatts (zweiter Pin, `host:port#blatt`). Zeigt der Server später einen anderen, geht nichts hinaus; der Dialog „Der Server hat einen neuen Schlüssel“ nennt beide, übernommen wird erst mit abgeschriebenem neuem Fingerabdruck oder still über einen Code mit `fp` vom angemeldeten Bildschirm. Ältere Fassungen ohne zweiten Pin merken ihn beim nächsten Verbindungsaufbau. |

Die Dialoge zum Fingerabdruck erklären in einfachen Worten, was er ist und in
drei Schritten, wo er in der Webapp steht (Texte `zert_text_*`, `setup_qr_pin_abtippen`).

Unter einer gepinnten eigenen CA gilt nur ein Blatt, das einen Server
ausweisen darf (EKU `serverAuth` oder gar keine EKU-Angabe).

Weil unter einer eigenen CA die Wurzel gepinnt wird und nicht das Blatt, übersteht
der Pin die regelmässige Erneuerung des Serverzertifikats durch Caddy (alle paar
Stunden). Unter einer öffentlichen CA fragt die App bei jedem neuen Serverschlüssel
(Caddy erneuert ACME-Zertifikate standardmässig mit neuem Schlüssel, etwa alle 60
Tage). Wechselt die Wurzel innerhalb einer Familie (ISRG Root X1 → X2, GTS R1 → R4
usw.), fragt sie nicht; die Familien stehen fest in `CA_FAMILIES`, nicht im frei
wählbaren `O=` des Subjekts. Andere Hosts prüft nur die System-CA-Liste.
Nutzerinstallierte CAs zählen nur, wenn der Nutzer das in den Einstellungen
ausdrücklich einschaltet.

**Logcat.** Die App schreibt nur über `network/util/AppLog.kt`, und das nur im
Debug-Build; dort zeigt der Netzmitschnitt Anfrage- und Statuszeile, nie Rümpfe,
und schwärzt `Authorization`, `Cookie` und `Set-Cookie`. R8 entfernt im Release
zusätzlich alle `android.util.Log`-Aufrufe (`proguard-rules.pro`).
`LogTest` verbietet rohe Log-Aufrufe ausserhalb der Hülle.

## Daten auf dem Gerät

Was zum Konto gehört, liegt verschlüsselt mit einem Schlüssel aus dem Keystore
(`security/StoreKey.kt`, AES-GCM, je Zweck abgeleitet und an Dateiname und
Zweck gebunden). Der Ablageschlüssel ist wie das Token unter einem Keystore-Schlüssel
mit `setUnlockedDeviceRequired` umhüllt (`EntsperrVault`, Alias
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
| Widget-Zahlen | `StoreCipher` |
| Vorschau-Ablage `files/vorschau/` | `StoreCipher`; Klartext älterer Fassungen wird verworfen |
| Bild-Zwischenspeicher `cache/image_http_cache` | OkHttp-Cache auf `EncryptedFileSystem`; Coil hat keinen eigenen Plattencache mehr, ein Klartext-Rest älterer Fassungen fällt beim Start weg |
| Gutschein-PDF (Nummer, PIN) | nie auf der Platte: in den Speicher geladen, gerendert aus einem memfd, der mit dem Betrachter oder dem Prozess vergeht |
| Bauanleitungen `cache/anleitung_*.bin` (höchstens 500 MB) | `EncryptedFileSystem` (Zweck `anleitungen`, an den Dateinamen gebunden, Endmarker); angezeigt aus einem Bereich ohne Namen (siehe unten); beim Abmelden gelöscht, Klartext älterer Fassungen (`pdfview_*`) beim Start |
| Teileliste-PDF `files/pdf/teileliste.bin` | AES-GCM (Ablageschlüssel, Zweck „teileliste“); die Ziel-App liest über den nicht exportierten `TeilelistenProvider` aus dem Speicher (Proxy-Deskriptor), nie Klartext auf der Platte; nach 30 Minuten gelöscht (WorkManager, dazu beim Start und beim Abmelden) |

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

**Abmelden:** Token, Bestand samt Kennzahlen und Ausgang, Vorschauen, beide
Bildcaches, PDFs, Widget-Zahlen und alle Meldungen der App sind danach
weg, die Marke des Preisalarms ebenfalls. Zuletzt erneuert `Ablageschluessel` den
Schlüssel (Datei und Keystore-Alias neu): Was mit dem alten verschlüsselt war, auch
gelöschte Reste auf dem Flash, ist nicht mehr lesbar. `SignOutCleansEverythingTest`
prüft das ausgeführt.

**Token und Ablagen unter `setUnlockedDeviceRequired`** (`EntsperrVault`): Preisalarm,
Widget und Ausgang arbeiten im Hintergrund nur in einem Prozess, der seit dem letzten
Entsperren läuft; ein bei gesperrtem Gerät neu gestarteter wartet bis zum Entsperren
(`readToken`, Rückzug von WorkManager). Abgefedert ist der Rest durch die Rotation mit
Wiederverwendungserkennung am Server und die harte Höchstdauer von 180 Tagen.

**Pins und Nutzer-CA-Schalter verschlüsselt:** Sie liegen in `design_spiegel.xml`
als `Vertrauenschiffre` (AES-GCM, an den Namen des Eintrags gebunden) unter einem
eigenen Ablageschlüssel (`vertrauen.schluessel`), den das Abmelden nicht erneuert:
Ein Pin gehört zum Server, nicht zum Konto. Was sich nicht entschlüsseln lässt,
gilt als „kein Pin“ bzw. „Schalter aus“; der Nutzer bestätigt dann neu. Klartext
älterer Fassungen wird einmal übernommen und gelöscht, später auftauchender nur
gelöscht (`TrustEncryptedTest`). Wer Code mit der UID der App ausführt,
kann den Keystore weiterhin benutzen wie die App.

**Kein Selbst-Update:** Die App kommt über Google Play und aktualisiert sich dort.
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
(`docs/SICHERHEIT.md`, „Android: Resilienz“).

**Kein Play Integrity:** Die App kommt über GitHub-Releases, nicht nur über Google Play.
Play Integrity setzt die Play-Dienste und eine Prüfung über Googles Server voraus: Geräte
ohne Google-Dienste (GrapheneOS, /e/) wären ausgesperrt, jeder Aufruf gäbe Google
Gerätesignale, und der selbst gehostete Server bräuchte ein Google-Cloud-Projekt. Schützen
würde es nichts, was der Server nicht ohnehin prüft (Rechte je Anfrage, Key Attestation).

**App-Sperre:** ein Sichtschutz der Oberfläche, keine Verschlüsselung. Sie
verdeckt die App nach der gewählten Zeit im Hintergrund; Hintergrundarbeit läuft
weiter, die Daten schützt der Keystore (siehe „Daten auf dem Gerät“). Das
Widget verdeckt seine Beträge, sobald die Sperre greifen kann
(`AppLock.hiddenWidget`). Entsperrt nur eine Signatur des eigenen Keystore-Schlüssels
(Biometrie oder Displaysperre, `CryptoObject`); der Zustand auf der Platte trägt ein
HMAC-Siegel aus dem Keystore (`AppLockStore`). Wer die Datei auf „entsperrt“ oder „aus“
ändert, bricht das Siegel, und die App startet gesperrt.

**Gerätesperre:** Geht der Bildschirm bei gesicherter Displaysperre aus, verwirft die App
den Schlüssel der lokalen Ablagen und das Token aus dem Speicher (`LockWipe`); beide kommen
erst nach dem Entsperren wieder aus dem Keystore. Anfragen in dieser Zeit scheitern wie ohne
Netz und werden nachgeholt, statt ohne Token zu gehen.

**Anmeldung:** Kein Token gilt ohne Ende. `never_expires` heisst nur noch „dauerhaft bis zur
Höchstdauer“ (Server: `TOKEN_MAX_DAYS`, Standard 90 Tage; der Tausch verlängert nicht), und die
App meldet sich nach 90 Tagen auch selbst ab. Eine Woche vor dem Ende (das kürzere aus den 90 Tagen
und `token_info.hard_expires_at` aus `/auth/me`) bittet sie um eine neue Anmeldung; ein 401 danach
meldet „Sitzung abgelaufen — bitte erneut anmelden“. Das Anmeldedatum liegt verschlüsselt und an das Token gebunden
(`TokenAblage.SIGNED_IN_SECRET`): Ein gelöschtes oder verändertes Datum gilt als abgelaufen.

R8 verkleinert und benennt um. Die eigenen Keep-Regeln (`app/proguard-rules.pro`)
halten nur, was über Reflexion oder das Framework erreicht wird: bei Workern
Konstruktor und `doWork()` und Rooms Datenbank-Konstruktoren. Die API-Modelle
werden umbenannt; ihre Serializer hält die Regel von kotlinx.serialization, und
`tools/apk-check.py` prüft am fertigen APK, dass `vertrag.SetItem` nicht
mehr unter seinem Namen steht.

**PDFs im isolierten Prozess:** `PdfRenderer` (pdfium) läuft nur in
`ui/pdf/PdfRenderDienst`, einem Dienst mit `isolatedProcess`: ohne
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

## Hinweise
- Bilder lädt Coil über den Bild-Client; auf der Platte liegen nur dessen
  verschlüsselter HTTP-Zwischenspeicher und die Vorschau-Ablage.


## Module

Abhängigkeiten nur in diese Richtung: `app → feature-* → core-*`; kein Bereich
kennt einen anderen, ohne Ausnahme; was mehrere Bereiche zeigen, liegt im Kernmodul
`core-ui-inventory`. Die Regel steht einmal in
`build-logic/convention/src/main/kotlin/ch/brickinventoryapp/buildlogic/edges/ModuleEdges.kt`:
Die Aufgabe `moduleEdgesCheck` (an `check`, in der CI für alle Module) führt sie
gegen die aufgelösten Kanten aus, `ModuleBoundariesTest` gegen die Build-Dateien.

Den gemeinsamen Android-Block setzen Konventions-Plugins aus `build-logic/`
(ein eigener Gradle-Bau, eingebunden in `settings.gradle.kts`, Plugin-IDs im
Versionskatalog). Ein Modulskript nennt nur seine Plugins, den Namespace, seine
Modulkanten und echte Zusatzabhängigkeiten:

| Plugin | setzt |
| --- | --- |
| `brickinventory.android.library` | `com.android.library`, compileSdk/minSdk aus `Sdk.kt`, Java und Kotlin 17 |
| `brickinventory.android.application` | dasselbe für `com.android.application`, dazu targetSdk |
| `brickinventory.android.unittests` | JVM-Tests ohne `isReturnDefaultValues` (Android ohne Robolectric wirft), voller Stack im Protokoll, Gruppe `unit-tests` |
| `brickinventory.android.compose` | Compose-Übersetzer, `buildFeatures.compose`, BOM und Gruppe `compose` |
| `brickinventory.android.hilt` | KSP, Hilt, `hilt-android` und `hilt-compiler` |
| `brickinventory.android.feature` | die vier oben, `core-ktx`, Navigation, Robolectric- und Compose-Testbibliotheken samt Testressourcen — ein Bereich |
| `brickinventory.detekt` | Aufgabe `detekt` (Regeln in `config/detekt/detekt.yml`, Länge und Verzweigung alter Funktionen in `baseline.xml`, Obergrenze `tools/detekt-limit.txt`); kommt mit library/application/jvm.library |
| `brickinventory.jvm.library` | `org.jetbrains.kotlin.jvm`, Java und Kotlin 17, Testprotokoll, detekt — für `core-model` |

Modulkanten (`project(":…")`) trägt keine Konvention ein; sie stehen im Skript
des Moduls, die Konvention prüft sie nur. Ein SDK-Sprung ist eine Zeile in
`build-logic/convention/src/main/kotlin/ch/brickinventoryapp/buildlogic/Sdk.kt`.
`core-model` und `core-contract` bleiben reines Kotlin (`brickinventory.jvm.library`).

| Modul | Paketstamm | Inhalt |
| --- | --- | --- |
| `core-model` | `ch.brickinventoryapp.model` | Fachtypen in `model.fach` (Beträge als `Geld` in Zehntausendsteln, Zeitpunkte als `Instant`), `Fehlercode` und Anmeldekennungen des Servers, reine Regeln (Passwortlänge, `otpauthAddress`), `fangeAusserAbbruch`, `Outcome` (`model.outcome`), Design und Helligkeit (`model.appearance`), `Message` (`model.text`), die Schnittstelle `AddressRules` (`model.address`) — reines Kotlin, ohne Android |
| `core-ui-state` | `ch.brickinventoryapp.uistate` | Zustand der Oberfläche ohne Compose: `Load`, `Operation`, `ErrorClass`, `ScrollMemory`, `ListView`, `ScannerOrigin`, Farb- und Kategorienamen; reines Kotlin, kennt nur `core-model`; Daten- und Wire-Schicht kennen es nicht |
| `core-contract` | `ch.brickinventoryapp.contract` | Wire-Format: Anfragen und Antworten des Servers (API v2) in `ContractSets.kt` usw. (eine Datei je OpenAPI-Tag; Pflichtfelder einer Antwort ohne Vorgabe, Testbauer `testX()` in testFixtures), erzeugt aus `Web-App/docs/openapi-v2.json` (`npm run contract` im Ordner `Web-App`, nie von Hand; Namen, Fachtypen und Rümpfe in `Web-App/scripts/contract-kotlin-mapping.js`), abgeleitete Werte in `Supplements.kt`, unter `vertrag.abbildung` die Abbildung auf die Fachtypen in `core-model`; reines Kotlin, kennt `core-model`, nicht umgekehrt; eingebunden nur von `core-data` |
| `core-resources` | `ch.brickinventoryapp.resources` | Texte (de/en), Schriften, Bilder; `ch.brickinventoryapp.resources.R` und `errorTextToCode` (welcher Text einen Fehlercode des Servers nennt); kennt nur `core-model` |
| `core-network` | `ch.brickinventoryapp.network` | Wächter-Interceptor (`ServerWaechter`), Netzrichtlinie, Adress- und Bild-Host-Prüfung (für die Bereiche als `NetworkAddressRules` hinter `AddressRules`; kein Bereich kennt `core-network`), `Protokoll` (Logcat nur im Debug-Build); kennt weder Room noch Hilt |
| `core-security` | `ch.brickinventoryapp.security` | Token-Tresor im Keystore, Ablageschlüssel und verschlüsselte Ablagen, TLS-Vertrauen zum eigenen Server (Pins), Passkey-Regeln; kennt weder Room noch Repositories |
| `core-offline` | `ch.brickinventoryapp.offline` | Room samt Schema (`core-offline/schemas`, SQLCipher), Offlineablage, Ausgang und lokale Anwendung von Bearbeitungen, alles in Fachtypen; kennt weder Netz noch Repositories noch das Wire-Format |
| `core-data-api` | `ch.brickinventoryapp.dataapi` | Was die Bereiche von der Datenschicht sehen: Repository-Schnittstellen je Bereich (`dataapi.account`, `.catalog`, `.collection`, `.finances`, `.parts`), `AccountView`, `StockReconciliation`, `Baseline`, `MessageChannel`, `LoginStore`, Sitzungssignale und -ablage (`dataapi.session`: `SessionStore`, `Credentials`, `ServerLogout`, `SessionCleanup` …), Geräteablagen (`dataapi.device`), `SetCreator`, `InstructionRepository`/`InstructionFiles` und ihre Typen; ohne Retrofit, DataStore, Room und Hilt. Die Bereiche, `core-session` und `core-state` hängen nur hieran (`ModuleEdges.depthCores` verbietet `feature-* → core-data`, `ModuleEdges.cores` `core-session`/`core-state → core-data` im Hauptcode) |
| `core-data` | `ch.brickinventoryapp.data` | Retrofit, OkHttp, Repositories (geben Fach- und Ansichtstypen zurück), DataStore, Senden des Ausgangs (Abgleich, Worker), Abmelde-Arbeiter, Vertrag und Strom des PDF-Auftrags. Implementierungen der Schnittstellen aus `core-data-api` nach Bereich in `data.catalog`, `data.collection`, `data.parts`, `data.finances`, `data.account`, `internal`, gebunden in `di/RepositoryModule`; gemeinsamer Kern (Abrufhelfer; `Outcome` liegt in `core-model`) in `data.repository`, kennt keinen Bereich (ModuleBoundariesTest). Testhilfen (Test-API, Testserver, Repository-Fabriken) in `src/testFixtures`, Paket `data.testing` |
| `core-services` | `ch.brickinventoryapp.services` | CSV-Import und PDF-Export im Hintergrund sowie stündlicher Preisalarm, alles über WorkManager (keine Vordergrunddienste); hängt an `core-data` |
| `core-ui` | `ch.brickinventoryapp.ui` | Design-System: Theme und Bausteine ohne Fachwissen (Karten, Zeilen, Suchfeld, Dialoge, Kamera-Bausteine, geheime Zwischenablage); kennt keine Ansichten und keine Servermodelle |
| `core-ui-inventory` | `ch.brickinventoryapp.shared` | Fachliche Bausteine mehrerer Bereiche: Filterblatt, Haushalt- und Lagerortwahl, eigene Einträge, Preisdiagramm, Wertkacheln; hängt nur an `core-model`, `core-resources`, `core-ui` (Paketstamm aus der Zeit als `feature-gemeinsam`) |
| `core-session` | `ch.brickinventoryapp.session` | Sitzung samt `AppUiState`, Kontowerte und der SitzungsDienst, der Anmeldung, Abmeldung und Einstellungen über die Bildschirme hinweg folgt; kennt weder Filter noch ViewModels |
| `core-state` | `ch.brickinventoryapp.state` | Blickfeld, Texte, Basis der Bereichs-ViewModels, AppViewModel; liest die Sitzung aus `core-session`, ohne `core-ui` und ohne Compose (`Modulkanten.withoutUi`) |
| `core-navigation` | `ch.brickinventoryapp.navigation` | `Bereichsumgebung`: was jeder Bereich von der App zum Zeigen seiner Ziele bekommt (NavController, Bilder, Snackbar, Sitzung, Blickfeld, Rollgedächtnis) — einzelne Flüsse und Rückrufe, kein AppViewModel |
| `core-testing` | `ch.brickinventoryapp.testing` | Nur `Sources` (Quelltext lesen für Strukturprüfungen), ohne Modulkanten; alle anderen Testhilfen liegen als `testFixtures` im Modul, das sie brauchen (`offline.testing`, `data.testing`, `session.testing`, `state.testing`), nur als `testImplementation` |
| `feature-login` | `ch.brickinventoryapp.login` | Anmelden, Server einrichten, QR |
| `feature-catalog` | `ch.brickinventoryapp.catalog` | Katalog und Katalog-Detail |
| `feature-collection` | `ch.brickinventoryapp.collection` | Galerie, Set-Detail, Merkliste, Käufe, Vergleich, Scanner |
| `feature-parts` | `ch.brickinventoryapp.parts` | Teile, Minifiguren, eigene Einträge, Teilelisten |
| `feature-finances` | `ch.brickinventoryapp.finances` | Finanzen, Gutscheine, PDF-Betrachter |
| `feature-account` | `ch.brickinventoryapp.account` | Einstellungen |
| `feature-management` | `ch.brickinventoryapp.management` | Monitoring für Verwalter |
| `app` | `ch.brickinventoryapp.app` | Setzt die Navigation zusammen (jeder Bereich hält seine Routen, fremde Ziele öffnet er über Rückrufe, die nur `TargetEnvironment` erfüllt), Hilt-Einstieg, Activity, CSV-Import-Balken, Widget |

Jedes Modul hat seinen eigenen Paketstamm: Paket = Stamm + bisheriger
Unterpfad (`ui.screens` in `feature-collection` heisst
`ch.brickinventoryapp.collection.ui.screens`); `core-ui` und `core-data` beginnen
schon mit ihrem Stamm (`ch.brickinventoryapp.ui.*`, `ch.brickinventoryapp.data.*`).
Die Tests eines Moduls liegen direkt im Stamm. Aus einem Import ist so das Modul
ablesbar, und kein Paket verteilt sich auf zwei Module; `ModuleBoundariesTest` prüft
es an jeder Kotlin-Datei. Die R-Klassen folgen dem `namespace` des Moduls
(`ch.brickinventoryapp.core.ui.R`, `ch.brickinventoryapp.resources.R`), die der
App bleibt `ch.brickinventoryapp.R`. Was ein Modul dem anderen zeigt, ist
öffentlich, der Rest `internal`.

## Tests

```bash
./gradlew testDebugUnitTest :core-model:test
```

Die Tests liegen neben dem Code ihres Moduls, auch die Bildschirmfotos eines Bereichs
(`<bereich>/src/test`, `*PhotoGridTest` und `*PhotoVariantsTest`); nur was mehrere
Bereiche zusammen prüft (App-Rahmen, Abläufe, Struktur), liegt in `app/src/test`.
Gemeinsame Testhilfen: die testFixtures von `core-ui` (`PhotoStudio`, `SampleImages`,
`ImageRequests`, `driveUntil`) und von `core-state` (`SampleWorld`, `ContextTexts`,
`noActions`). Robolectric und Roborazzi laufen auf der JVM. Gerätetests liegen in
`src/androidTest` von `app` (Start, Einrichtung, Anmeldung, Set hinzufügen, Offline-Hinweis, Reiterleiste), `core-offline` (SQLCipher, Migrationen) und
`core-security` (Keystore) und laufen im CI-Job `device-tests` auf einem Emulator.

Jeder Bereich hat `@Preview`s seiner Bildschirme (Inhalt, leer, lädt, Fehler) in
`src/debug`; Roborazzi fotografiert jede Vorschau (build-logic,
`PreviewScreenshotConvention`), die Referenzen liegen in `<bereich>/src/test/screenshots`.
Neu aufnehmen: `./gradlew :feature-…:recordRoborazziDebug`. `PreviewGoldensTest` hält
Vorschauen und Bilder im Gleichschritt.

Das Baseline Profile (`app/src/release/generated/baselineProfiles/baseline-prof.txt`)
erzeugt das Modul `baselineprofile` auf einem Emulator, den Gradle anlegt:
`./gradlew :app:generateBaselineProfile`. Ohne Server nimmt es nur den Start auf; für die
Reiter Server und Zugang als Argumente mitgeben
(`-Pandroid.testInstrumentationRunnerArguments.server=https://…`, ebenso `user`, `password`
und `fingerprint`: der SHA-256 des Wurzelschlüssels in Hex, wenn der Server eine eigene CA
hat). Ab einem Server bricht der Generator ab, wenn die Anmeldung die Reiter nicht erreicht.
Die eingecheckte Fassung ist von Hand gesetzt (Start, Anmeldung, Hauptreiter), bis ein
Lauf mit Emulator sie ersetzt. Das macht jede Nacht der Workflow
`android-baseline-profile.yml`: Er startet im Runner einen eigenen Testserver (Postgres als
Dienst, Web-App aus `Web-App/`, davor Caddy mit einer CA nur für `10.0.2.2` aus
`scripts/setup-ca.sh`), legt mit `Web-App/scripts/profile-account.js` ein Wegwerfkonto mit
Beispielsammlung an – Name und Passwort zufällig, nur in diesem Lauf –, nimmt das Profil auf,
legt es als Artefakt `baseline-profile` ab und schlägt es als Pull-Request auf dem Zweig
`baseline-profile/<basis>` vor. Geheimnisse oder Variablen im Repository braucht er nicht.

- `SourceRatchetTest` hält fest, wie viele Testfunktionen Quelltext lesen,
  wie oft Tests in Echtzeit warten und wie viele Namen voll qualifiziert stehen;
  jede Zahl steht genau auf dem gemessenen Wert und darf nur sinken.
- `counter-checks/` enthält Patches, die etwas kaputt machen; der CI-Job
  `counter-checks` misst, dass der im Kopf genannte Test dann rot wird
  (`tools/counter-checks.py`). Patches gibt es nur noch für sicherheitskritische
  Tests (TLS und Pins, Token-Tresor und Keystore, Umgang mit dem Token, Rechte),
  höchstens 149 (`AndroidWorkflowTest`). Jede andere Gegenprobe steht im Kopf ihres
  Tests: was kaputt gemacht wurde und welcher Test rot war. Ob alle Patches noch auf den Stand passen, prüft
  `python3 tools/counter-checks.py --check counter-checks` ohne Gradle in Sekunden
  (in der CI der Job `counter-checks-fit` bei jedem Push); einzelne Patches misst
  `python3 tools/counter-checks.py counter-checks <name>.patch …`.
- ViewModel- und Oberflächentests laufen im Takt: `PfadServer.imTakt()` antwortet
  ohne Netz im aufrufenden Faden und liest jede Antwort gegen das DTO der Methode.

## Abhängigkeiten und Lieferkette

`.github/dependabot.yml` gilt für Gradle, die npm-Pakete der Web-App, die
Docker-Images (Digests) und die GitHub-Actions (Commit-SHAs). Dependabot erzeugt
montags früh gesammelte Pull-Requests für kleine Sprünge und einzelne für grosse,
neue Fassungen frühestens drei Tage nach Erscheinen. `graphics-path` steigt nicht
automatisch, `datastore-preferences` kommt als eigener PR: Ob die Bibliotheken
16-KB-ausgerichtet sind, misst die CI am fertigen APK (siehe INVARIANTEN.md). Die
Begründung steht als Kommentar an der Regel.

### Gradle-Wrapper

Vier Dateien gehören zusammen und müssen alle im Repository liegen — ohne sie
lässt sich das Projekt auf einem frischen Rechner nicht bauen. `.gitignore`
nimmt sie deshalb ausdrücklich von den `build/`-Regeln aus:

```
gradlew                              Startskript (Linux/macOS, muss ausführbar sein)
gradlew.bat                          Startskript (Windows)
gradle/wrapper/gradle-wrapper.jar    lädt und startet die Distribution
gradle/wrapper/gradle-wrapper.properties   welche Fassung, und ihr Hash
```

`gradle-wrapper.jar` wird bei **jedem** Build ausgeführt. Eine untergeschobene
Fassung wäre beliebiger Code auf jedem Entwicklerrechner und in der CI —
`gradle/actions/setup-gradle` prüft die Datei in jedem Gradle-Job von
`.github/workflows/android.yml` gegen die von Gradle veröffentlichten
Prüfsummen.

Die Zeilenenden der beiden Startskripte hält `.gitattributes` fest: `gradlew`
auf LF, `gradlew.bat` auf CRLF. Ohne das macht ein Windows-Checkout mit
`core.autocrlf=true` aus `gradlew` eine Datei, die keine Shell mehr startet.

#### Prüfsumme der Distribution

`gradle-wrapper.properties` enthält ein `distributionSha256Sum`. Damit wird die
heruntergeladene Gradle-Distribution gegen einen erwarteten Hash geprüft, statt
blind ausgepackt zu werden — bei einer App, die einen langlebigen Bearer-Token
hält, ist das die billigste Absicherung, die es gibt.

Der eingetragene Wert stammt aus Gradles Veröffentlichung und gilt nur für die
Fassung in `distributionUrl` derselben Datei. Ob er die amtliche Prüfsumme ist,
misst `tools/gradle-wrapper-check.py` in jedem CI-Job, bevor Gradle startet.

**Beim Anheben der Gradle-Fassung muss die Zeile mitwandern**, sonst bricht der
nächste Build mit „Verification of Gradle distribution failed" ab. Die neue
Prüfsumme lässt sich nicht raten, sie muss von der Quelle kommen — entweder von
<https://gradle.org/release-checksums/> oder:

```bash
curl -sS https://services.gradle.org/distributions/gradle-<fassung>-bin.zip.sha256
```

Am einfachsten erledigt das der Wrapper selbst, dann stimmen Fassung und Hash
automatisch zusammen:

```bash
./gradlew wrapper --gradle-version <fassung> --gradle-distribution-sha256-sum <hash>
```

Danach `./gradlew --version` — schlägt es fehl, stimmt die Zeile nicht.

#### Prüfsummen der Abhängigkeiten

`gradle/verification-metadata.xml` hält SHA-256 und PGP-Schlüssel jeder
Abhängigkeit fest. Nach einem Versionssprung unter *Actions → Android-App → Run
workflow* den Zweig wählen und `checksums` ankreuzen. Der Lauf legt einen
Zweig `checksums/<Lauf>` und einen Pull-Request an; dessen Text listet neue
Komponenten, geänderte Prüfsummen und neu vertraute Schlüssel — solche mit
Gruppen-Regex zuerst, denn sie gelten für jedes künftige Paket der Gruppe.
Solche Regex fasst Gradle selbst zusammen. Eine Liste einzelner Gruppen statt
der Regex verfehlte Plugin-Marker (z. B. `com.android.library`), die nur über
die Regex vertraut waren; deshalb bleibt es bei der Regex, und die Prüfsumme
jedes Artefakts gilt zusätzlich.
Dafür einmalig *Settings → Actions → General → Allow GitHub Actions to create
and approve pull requests* einschalten; sonst bleibt nur der Zweig, und der
Pull-Request wird von Hand gestellt. Die CI des Zweigs startet nicht von selbst
(Pull-Request schliessen und wieder öffnen).

### Was NICHT automatisch aktualisiert werden sollte

Diese Sprünge sind Umbauten und gehören einzeln gebaut und ausprobiert:

- **Navigation 2 → 3**: anderes Navigationsmodell, betrifft alle vier
  Teilgraphen.
- **AGP 9.5**: Mit 9.5.0 fehlten im Release-APK Texte, die erreichbarer Code
  benutzt; AGP bleibt auf 9.4.1, bis das geklärt ist (Begründung im
  Versionskatalog bei `agp`).

Die Stände stehen in `gradle/libs.versions.toml`; welche neuere Fassung es
gibt, meldet der CI-Schritt „Sind die Abhängigkeiten auf der neuesten Fassung?“
(`tools/versions-check.py`).

## Zwei Arten von Tests

Der Unterschied ist wichtig:

**Verhaltenstests** führen Code aus. `BrickRepositoryErrorMappingTest` startet
einen echten HTTP-Server (MockWebServer) und prüft, was das Repository aus
einer Antwort macht — 409 mit Fehlerrumpf, 500 ohne, Zeitüberschreitung,
Verbindungsabriss. `ErrorTextsTest` ruft die Zuordnung Ursache → Text direkt
auf. Solche Tests sind die wertvollen: Sie finden, ob eine Regel WIRKT.

**Quelltextlesende Tests** suchen Muster im Code und finden nur, ob eine Regel im
Code STEHT, nicht ob sie wirkt. Sie bleiben für Struktur (Dateien, Abhängigkeiten,
Verbote). Compose-Bildschirme, Navigation und DataStore laufen mit Robolectric und
der Compose-Testregel auf der JVM und bekommen Verhaltenstests.

Faustregel: Was sich aufrufen lässt, bekommt einen Verhaltenstest. Die Frage lohnt
sich auch, wo es schwer scheint: Was schwer prüfbar ist, ist
meistens nicht zu kompliziert, sondern nur mit etwas verwoben, das es nicht
braucht. `fehlerTextId()` und die Bereichsquelle der `Offlineablage` sind
beides Beispiele dafür.

Gemeinsame Helfer für die zweite Art stehen in `core-testing/…/Sources.kt` —
insbesondere `fenster()` (misst ZEILEN, nicht Zeichen) und `withoutComments()`.
`Quellen.wurzel` legt die Quellen aller Module zu einem Baum zusammen.

## Release signieren

Ein Release-Build ohne Signatur ergibt ein APK, das sich nicht installieren
lässt. Vier Angaben werden gebraucht: Pfad zum Schlüsselspeicher, dessen
Passwort, der Alias und dessen Passwort.

Das Buildskript liest sie aus ZWEI Quellen, in dieser Reihenfolge —
Umgebungsvariable zuerst, dann Gradle-Property:

| Umgebungsvariable         | Gradle-Property         |
|---------------------------|-------------------------|
| `BRICK_KEYSTORE_PFAD`     | `brickKeystorePfad`     |
| `BRICK_KEYSTORE_PASSWORT` | `brickKeystorePasswort` |
| `BRICK_KEY_ALIAS`         | `brickKeyAlias`         |
| `BRICK_KEY_PASSWORT`      | `brickKeyPasswort`      |

Fehlen sie, baut `assembleRelease` UNSIGNIERT durch statt abzubrechen — ein
lokaler Bau soll nicht daran scheitern, dass jemand die Werte nicht gesetzt hat.

### Schlüsselspeicher erzeugen (einmalig)

```
keytool -genkeypair -v -keystore brick.jks -alias brickinventory \
  -keyalg RSA -keysize 2048 -validity 10000
```

DIE DATEI GEHÖRT NICHT INS REPOSITORY und braucht eine Sicherungskopie
ausserhalb des Rechners. Geht sie verloren, lässt sich eine installierte App
nie wieder aktualisieren — Android nimmt Updates nur mit demselben Schlüssel
an. Neu installieren hiesse deinstallieren, und damit wären die lokalen Daten
weg.

### Lokal: einmal hinterlegen

In `C:\Users\<name>\.gradle\gradle.properties` (Linux/macOS:
`~/.gradle/gradle.properties`):

```
brickKeystorePfad=C:/schluessel/brick.jks
brickKeystorePasswort=…
brickKeyAlias=brickinventory
brickKeyPasswort=…
```

Diese Datei liegt AUSSERHALB des Projekts und kann deshalb nicht versehentlich
mitcommittet werden — anders als eine `keystore.properties` neben dem
Buildskript, die beim nächsten `git add -A` dabei wäre. Vorwärtsschrägstriche
auch unter Windows: Ein Backslash ist in einer Properties-Datei ein
Fluchtzeichen.

Danach genügt `./gradlew assembleRelease`.

### Lokal: nur für eine Sitzung

PowerShell:

```powershell
$env:BRICK_KEYSTORE_PFAD = "C:\schluessel\brick.jks"
$env:BRICK_KEYSTORE_PASSWORT = "…"
$env:BRICK_KEY_ALIAS = "brickinventory"
$env:BRICK_KEY_PASSWORT = "…"
.\gradlew assembleRelease
```

### GitHub Actions

Der Schlüsselspeicher ist eine Binärdatei und muss als Base64 hinterlegt
werden:

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes("brick.jks")) | Set-Clipboard
```

Die Environments `release` und `release-beschreibung` lassen **nur den Zweig
`main`** zu (keine Etikett-Regel), mit Pflichtprüfern; Schritt für Schritt in
`docs/ANDROID-RELEASE.md`. Signiert wird aus `android-release.yml` in der
Fassung von `main`; die Jobs *APK signieren*, *Beschreibung signieren* und
`release` warten je auf ein Ja. Die Signierjobs lesen die Regeln über die API
und signieren nicht, wenn ein Pflichtprüfer fehlt oder mehr als `main` zugelassen ist.

Unter **Settings → General → Releases** *Immutable releases* einschalten: Der
Anhang `BrickInventory-<versionCode>.apk` im Release jedes Etiketts ist das,
worauf die signierte Beschreibung zeigt; er soll sich nach dem Veröffentlichen
nicht mehr ändern lassen. Der Workflow legt darum jede Release in **einem**
`gh release create` mit allen Anhängen an (`BrickInventory-<versionCode>.apk`,
`BrickInventory.apk`, `version-signiert.json`) und markiert sie als „Latest“;
danach ändert er nichts mehr an ihr.

Dazu ein **Tag-Ruleset** (Settings → Rules → Rulesets → New tag ruleset) für
`refs/tags/android-v*`: Anlegen, Ändern und Löschen nur für Administratoren
(Bypass-Liste), *Restrict updates* und *Restrict deletions* an. Ein Etikett
lässt sich sonst von jedem mit Schreibrecht setzen oder umhängen; der Workflow
signiert ohnehin nur Commits, die auf `main` liegen. `refs/tags/apk-neuste` bleibt
im Ruleset (*Restrict deletions*, *Restrict updates*): Es schützt das eingefrorene
Etikett, nach dem ältere installierte Fassungen noch fragen.

Wer `contents: write` hat, kann eine ältere Release wieder als „Latest“ markieren
und so ein Update zurückhalten; dagegen wirkt die Frist der Beschreibung (unten).
Schreibrecht darum nur an wenige Personen,
Zwei-Faktor-Pflicht für die Organisation und fein granulierte Token mit
Ablaufdatum statt klassischer PATs mit `repo`-Scope.

**Übergang:** Gleichnamige Repository-Secrets danach löschen. Der Workflow
braucht sie nicht mehr; solange sie bestehen, könnte jeder Job auf `main` sie
lesen, auch ohne Freigabe.

### Was ein Etikett vor dem Signieren erfüllen muss (sec17)

`android-release.yml` bricht ab, statt zu signieren, wenn eine dieser Bedingungen fehlt;
die Meldung nennt jeweils die Einstellung:

- **Etikett:** Es gibt `refs/tags/android-v…`, es zeigt auf den gebauten Commit, und
  dieser liegt auf `main`; die Prüfsummen bezeugt der Job *Übergabe an das Signieren*
  des Baulaufs (ohne Projektcode).
- **Environments `release` und `release-beschreibung`:** mindestens ein Pflichtprüfer,
  nur der Zweig `main` und *Allow administrators to bypass* **aus** (`can_admins_bypass: false`).
  *Prevent self-review* **an** (Fehler, nicht mehr Warnung: eine zweite Person prüft).
- **Keine Umgehung:** Kein Ruleset für `main` hat einen Bypass-Akteur; bei den Etiketten
  nur die Rolle *Repository admin*. Gelesen mit `REGELN_LESETOKEN` (`docs/ANDROID-RELEASE.md`, Schritt 6).
- **`main` geschützt per Ruleset** (Settings → Rules → Rulesets → New branch ruleset,
  Ziel `main`): *Require a pull request before merging*, *Require status checks to
  pass* (Android-App, Sicherheit) und *Block force pushes*. Gelesen wird
  `GET /repos/{repo}/rules/branches/main`; klassische Branch Protection allein zählt
  dort nicht.
- **Sicherheitslauf grün:** Der Job `Trivy (Android-Abhängigkeiten)` in `security.yml`
  muss für genau den Commit des Etiketts grün sein (läuft bei jedem Push auf `main`).
  Ist er noch nicht fertig, `Android-Release` danach von Hand mit dem Etikett starten. Ausnahmen nur mit
  Grund und Frist in `.github/trivy-android.ignore`.
- **Werkzeuge:** `zipalign` und `apksigner.jar` aus `build-tools/37.0.0` des Images
  `ubuntu-24.04`, gegen feste Prüfsummen. Verschwindet die Fassung aus dem Image,
  bricht der Schritt ab; die neuen Werte stehen dann im Protokoll eines Probelaufs und
  werden nach Prüfung im Schritt „Signieren“ eingetragen.

Etiketten bauen ohne Gradle-Cache aus anderen Läufen und mit leerem
Gradle-Benutzerverzeichnis; den Cache schreibt sonst nur der Baujob. Ausserhalb von
Etiketten liegt das probe-signierte APK als `BrickInventory.apk.probe-nicht-installieren`
im Artefakt. Die Herkunft bescheinigt `.github/workflows/android-attestation.yml`
(APK, Beschreibung, Bundle); `release` veröffentlicht nur Dateien mit den Prüfsummen,
die der Signierweg ausgab.

### Release-Zertifikat und Fassung

**Vor einer Neuinstallation prüfen** (wohin der feste Link `releases/latest` zeigt,
kann jeder mit Schreibrecht ändern; ein Update prüft die App selbst): Das Release-APK ist
mit dem Zertifikat

    SHA-256 a51ff2f425d94b6f31a06b7805013cc801791b28e58404dc26c7c8298380af06

signiert. `apksigner verify --print-certs BrickInventory.apk` muss in der Zeile
„certificate SHA-256 digest“ genau diesen Wert zeigen; derselbe steht im Text jedes
Release. Herkunft: `gh attestation verify BrickInventory.apk --repo addict85/BrickInventory
--signer-workflow addict85/BrickInventory/.github/workflows/android-attestation.yml`
(ebenso für `version-signiert.json` und das Bundle). Releases, die vor der Umbenennung
des Workflows erschienen, tragen als Aussteller noch `android-bescheinigung.yml`.

Vor dem Veröffentlichen prüft der Job `apk-check` zweierlei
(`tools/release-check.py`):

- **Zertifikat:** Das APK muss mit einem der Zertifikate in
  `tools/release-certificate.sha256` signiert sein. Den Wert liefert
  `keytool -list -v -keystore brick.jks` (Zeile `SHA256:`; Doppelpunkte und
  Grossschreibung sind gleichgültig). Wird der Schlüssel je gewechselt
  (Rotation), kommt der neue Wert als zweite Zeile dazu. Ein Lauf ohne Etikett
  signiert mit einem Wegwerfschlüssel und muss genau an dieser Prüfung
  scheitern; so läuft sie bei jedem Bau.
- **Fassung:** Der versionCode muss über dem der veröffentlichten
  Beschreibung liegen (gleich nur für denselben Commit); gelesen wird
  `version-signiert.json` der als „Latest“ markierten Release. Trägt diese keine
  (die Fassungen bis `android-v2026.11.12.1`), gilt übergangsweise der eingefrorene
  Stand von `apk-neuste`. Ein Etikett auf einem älteren Commit von `main` wird so
  nicht zum „neusten APK“. Der Job `release` prüft dasselbe unmittelbar vor dem
  Anlegen noch einmal; zwei Etiketten laufen dort nacheinander
  (`concurrency: android-release-neuste`).

### Signierte Beschreibung, Prüfsumme des Baus

- **`version-signiert.json`** (in der Release jedes Etiketts; die App liest sie über
  `releases/latest/download/`): Der Job *APK signieren*
  schreibt versionCode, versionName, Commit, die Adresse des
  Fassungsanhangs, Grösse und SHA-256 des APK; signiert wird das nur mit dem
  eigenen **Beschreibungsschlüssel** (`beschreibungssignatur`, unten,
  `openssl dgst -sha256`). Der APK-Schlüssel signiert keine Beschreibung mehr
  (seit 12.11.2026; der Übergangsweg `signatur` ist entfernt). Die App liest nur diese Datei
  und prüft das geladene APK danach gegen die Prüfsumme. Wer nur Schreibrecht am
  Repository hat, kann so kein Update umleiten oder eine ältere Fassung
  anbieten. `apk-check` prüft Signaturen und Inhalt vor dem Veröffentlichen.
- **Frist (sec10 N1):** Die Beschreibung trägt `ausgestellt` und `gueltigBis`
  (7 Tage, Sekunden seit 1970, UTC). Die App merkt sich den höchsten gesehenen
  versionCode und den spätesten Ausstellungszeitpunkt. Eine ältere oder
  abgelaufene Beschreibung meldet sie in den Einstellungen („veraltet oder
  manipuliert“ bzw. „eine neuere Fassung könnte existieren“) statt „aktuell“; ein
  Zurückhalten, etwa indem eine ältere Release wieder „Latest“ wird, bleibt so nicht
  mehr still. Angeboten wird aus einer abgelaufenen Beschreibung trotzdem, wenn sie
  neuer ist als die installierte Fassung; die Messlatte verschiebt sie nicht. **Auffrischen:** Spätestens alle 7
  Tage ein neues Etikett `android-v…` setzen, notfalls auf denselben Commit von
  `main`. Gleicher versionCode und Commit gelten dabei als Wiederholung, die App
  bietet nichts an und sieht nur die neue Frist.
- **`version.json` (unsigniert):** Liegt nur noch im eingefrorenen `apk-neuste`
  (Stand 2.11.2026) für Fassungen vor sec8 N4; neue Releases tragen sie nicht,
  denn keine App liest sie unter `releases/latest`. Diese Geräte brauchen das
  Update einmal von Hand.
- **Prüfsumme des Baus:** Der Baujob misst das unsignierte APK und Bundle gleich
  nach `assembleRelease`, bevor Lint und weitere Gradle-Läufe Projektcode
  ausführen; signiert werden nur genau diese Bytes (bezeugt vom Job *Übergabe an das Signieren*).
- **Schlüsselrotation:** Das Finden von Updates hängt nicht am APK-Schlüssel; eine
  v3-Rotation des APK-Schlüssels braucht keine Rücksicht auf die Beschreibung.
  Fassungen ohne Beschreibungsschlüssel (vor dem 10.11.2026) finden kein Update
  mehr und brauchen es einmal von Hand.

### Beschreibungsschlüssel (sec11 H1)

Ein Schlüssel signiert Daten nur für einen Zweck: Der APK-Schlüssel signiert
APKs, die Beschreibung bekommt einen eigenen ECDSA-Schlüssel (P-256). Kennt die
App einen solchen Schlüssel (`core-resources/src/main/res/raw/description_key.pem`),
nimmt sie nur dessen Signatur an. Ist die Datei leer, nimmt sie keine Beschreibung an.

**Stand:** Eingerichtet (10.11.2026): ein Schlüssel in
`description_key.pem`. Das Secret `BESCHREIBUNG_SCHLUESSEL` gehört
verschlüsselt, mit eigener Passphrase `BESCHREIBUNG_PASS`, in die Environment
`release-beschreibung` (Umzug: `docs/ANDROID-RELEASE.md`). Ein Release ohne die
Secrets bricht in *APK prüfen* ab.

Einrichten (einmalig, in dieser Reihenfolge):

1. Schlüssel erzeugen, ausserhalb des Repositorys:
   `openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out beschreibung.pem`
2. Den Schlüssel mit eigener Passphrase verschlüsseln
   (`openssl pkey -in beschreibung.pem -aes256 -out beschreibung-verschluesselt.pem`)
   und als `BESCHREIBUNG_SCHLUESSEL`, die Passphrase als `BESCHREIBUNG_PASS` in die
   Environment `release-beschreibung` legen. Fehlt eines davon, bricht der Job
   *Beschreibung signieren* ab.
3. Den öffentlichen Teil (`openssl pkey -in beschreibung.pem -pubout`) an
   `description_key.pem` anhängen und veröffentlichen. Ab dieser
   Fassung gilt für die App nur noch die Beschreibungssignatur. Fehlt das Secret
   bei einem Etikett, obwohl die App einen Schlüssel nennt, bricht `apk-check`
   ab, statt eine Beschreibung zu veröffentlichen, die die Geräte ablehnen.

Wechseln: den neuen öffentlichen Schlüssel dazuschreiben und veröffentlichen,
erst danach das Secret tauschen, den alten Eintrag später entfernen. Die App
nimmt jeden Schlüssel der Datei an.

Die Signatur mit dem APK-Schlüssel (`signatur`) ist entfernt (12.11.2026): Der
Signierjob exportiert den APK-Schlüssel nicht mehr als PEM, `apk-check` lehnt eine
Beschreibung ab, die das Feld wieder trägt.

Dazu gehört eine Branch-Protection (oder ein Ruleset) auf `main`: Merge nur
über Pull-Request mit grüner CI, kein Force-Push. Sonst genügt ein direkter
Push, um Code bis vor die Freigabe zu bringen.

| Secret              | Inhalt                        |
|---------------------|-------------------------------|
| `KEYSTORE_BASE64`   | der kopierte Base64-Text      |
| `KEYSTORE_PASSWORT` | Passwort des Schlüsselspeichers |
| `KEY_ALIAS`         | `brickinventory`              |
| `KEY_PASSWORT`      | Passwort des Schlüssels       |
| `BESCHREIBUNG_SCHLUESSEL` | Beschreibungsschlüssel, verschlüsselt (PEM, oben; Environment `release-beschreibung`) |
| `BESCHREIBUNG_PASS` | dessen Passphrase (Environment `release-beschreibung`) |

Der Job *APK signieren* schreibt den Schlüsselspeicher nach `$RUNNER_TEMP`, signiert
das unsignierte APK aus dem Bau-Job mit `apksigner` aus dem SDK des Runners und
gibt nur das Ergebnis weiter; Gradle und Werkzeuge aus dem Repository sieht der
Schlüssel nie. Fehlt für ein Etikett eines der Secrets, wird der Lauf rot, statt
etwas Uninstallierbares zu veröffentlichen.

**Restrisiko:** Der Signaturschlüssel liegt als Environment-Secret bei GitHub.
Wer die Environment-Regeln ändern kann (Administrator), kann signieren lassen.
Ein Schlüssel ausserhalb von GitHub (HSM/KMS) wäre stärker; für eine
selbst verteilte App ohne Play-Konto ist das hier bewusst nicht umgesetzt.

### Prüfen, ob es geklappt hat

```
apksigner verify --print-certs BrickInventory.apk
```

Das Werkzeug liegt im Android SDK unter `build-tools/<version>/`.
