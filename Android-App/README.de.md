# BrickInventory Manager Android App

*Deutsch · [English](README.md)*

Kotlin + Jetpack Compose App für den BrickInventory Manager Server.

## Voraussetzungen
- **JDK 17** (JDK 21 funktioniert ebenfalls) — `java -version` muss 17 oder
  höher melden
- **Android SDK** mit Plattform **37** (`compileSdk = targetSdk = 37`,
  `minSdk = 30`, siehe `build-logic/…/Sdk.kt`); die passenden Build-Tools holt
  AGP beim ersten Bau selbst, sobald die SDK-Lizenzen angenommen sind
- Android Studio in einer Fassung, die die AGP-Version aus `gradle/libs.versions.toml`
  (`agp`) versteht — nur nötig, wenn
  in der IDE gearbeitet wird; auf der Kommandozeile reichen JDK und SDK
- Gradle muss **nicht** installiert sein: der mitgelieferte Wrapper holt
  die Gradle-Version aus `gradle/wrapper/gradle-wrapper.properties` selbst
  (siehe *Gradle-Wrapper* weiter unten)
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
| `./gradlew assembleRelease` | `app/build/outputs/apk/release/BrickInventory.apk` — minifiziert; signiert nur, wenn die Schlüsselwerte `BRICK_KEYSTORE_*` gesetzt sind (siehe „Release“) |
| `./gradlew lintRelease` | `app/build/reports/lint-results-release.html` |
| `./gradlew resolveLockedClasspaths --write-locks` | erneuert die `gradle.lockfile` je Modul nach einer Änderung an Abhängigkeiten; ohne das bricht der Bau ab, sobald sich eine Fassung ändert |
| `./gradlew detekt` | Kotlin-Prüfung je Modul, Funde unter `*/build/reports/detekt/detekt.txt`; rot bei jedem Fund |
| `./gradlew ktlintCheck` / `ktlintFormat` | Nur die ktlint-Regeln (detekt-formatting, Einstellungen aus `detekt.yml`): prüfen bzw. umschreiben; `detekt` prüft sie ohnehin mit |
| `./gradlew assembleRelease -PcomposeCompilerReports=true` | Compose-Compiler-Berichte und -Kennzahlen je Modul unter `*/build/compose-compiler/` (stabile Klassen, überspringbare Composables); was als stabil gilt, ohne selbst kompiliert zu werden, steht in `config/compose-stability.conf` |
| `./gradlew installDebug` | baut und installiert auf dem angeschlossenen Gerät (`adb devices`) |
| `./gradlew clean` | löscht die `build/`-Ordner aller Module (nicht `build-logic/`, das ein eigener Bau ist) |

Unter Windows `gradlew.bat` statt `./gradlew` verwenden.

### Erster Lauf dauert lange

Der Wrapper lädt beim ersten Aufruf Gradle (~140 MB), danach ziehen AGP,
Kotlin, KSP und die Abhängigkeiten nochmals einige hundert MB. Das passiert
einmal pro Rechner; Gradle legt alles unter `~/.gradle/` ab.

Benötigte Hosts — hinter einem restriktiven Proxy müssen diese erreichbar sein:

- `services.gradle.org` (die Gradle-Distribution)
- `dl.google.com` / `maven.google.com` (AGP, AndroidX, ML Kit, das SDK selbst)
- `maven-central.storage-download.googleapis.com` (Googles Kopie von Maven Central: Kotlin, Retrofit, OkHttp,
  Coil, Hilt; `settings.gradle.kts` fragt sie zuerst, auch die Robolectric-Tests laden ihr Android von dort)
- `repo.maven.apache.org` (Maven Central selbst, nur für das, was der Kopie fehlt)
- `plugins.gradle.org` (Plugin-Auflösung)

## Erster Start
1. In der Webapp unter Einstellungen den QR-Code für die Android App erzeugen
   und in der App scannen — oder die https-Adresse des Servers von Hand
   eintragen, z. B. `https://brick.fritz.box`.
2. Bei Eingabe von Hand: den Fingerabdruck bestätigen (siehe unten), dann mit
   Benutzername und Passwort anmelden.

## Funktionen
- **Einrichtung** – QR-Code aus der Web-App (Menü unter dem Benutzernamen → Android-App), Zertifikat gepinnt, App-Sperre
- **Sammlung** – Sets, Teile und Minifiguren anzeigen, suchen, hinzufügen, löschen; Barcode- und Texterkennung
- **Offline** – Bestand verschlüsselt auf dem Gerät, Änderungen im Ausgang, nachgeholt mit Netz
- **Merkliste und Preisalarme** – Wunschsets mit Marktpreis, Benachrichtigung beim Zielpreis
- **Katalog und Anleitungen** – Sets nachschlagen, Bauanleitungen als PDF
- **Bauliste** – welche Teile für ein Set noch fehlen; aus dem Set-Detail geöffnet beim Set gespeichert, als BrickLink-XML exportierbar
- **Finanzen** – Portfolio-Wert mit Preisen von BrickLink oder Brick Owl, Kaufpreise, Gutscheine
- **Freigaben** – die eigene Sammlung zum Ansehen teilen und geteilte Sammlungen öffnen
- **Konto** – Passwort, zweiter Faktor, Passkeys (auch auf dem Gerät anlegen), Geräte, Haushalt; Widget mit Sammlungswert
- **Import und Export** – CSV-Dateien einlesen, die ganze Sammlung als ZIP speichern

## API
Die App kommuniziert ausschliesslich über `/api/v2/` mit Bearer-Token-Authentifizierung.
Angemeldete Geräte verwaltet die Web-App unter Konto & Einstellungen → Geräte.

## Hinweise
- Bilder lädt Coil über den Bild-Client; auf der Platte liegen nur dessen
  verschlüsselter HTTP-Zwischenspeicher und die Vorschau-Ablage.

## Release

Ausgeliefert wird die App **über Google Play** und als **freie Fassung** ohne Google-Dienste: Ein
Etikett `android-v…` auf `main` baut das App-Bundle, die CI signiert es mit dem Upload-Schlüssel und
liefert es in Play ein; Play signiert mit dem App-Signaturschlüssel. Aus demselben Commit entsteht
mit `-Pdistribution=foss` (build-logic, `Distribution.kt`: ZXing statt ML Kit, kein Passkey-Anbieter
von Play, eigene `gradle-foss.lockfile`) das APK an der GitHub-Release, mit eigenem Schlüssel
signiert ([../docs/RELEASING.md](../docs/RELEASING.de.md),
[../docs/REPRODUCIBLE-BUILDS.md](../docs/REPRODUCIBLE-BUILDS.de.md)). Lokal signiert
`assembleRelease` mit eigenen Werten (`BRICK_KEYSTORE_PATH`, `BRICK_KEYSTORE_PASSWORD`,
`BRICK_KEY_ALIAS`, `BRICK_KEY_PASSWORD`) — nur für eigene Geräte, nicht als zweiter Vertriebsweg.
Alles Weitere: [../docs/ANDROID-RELEASE.md](../docs/ANDROID-RELEASE.de.md).

## Weiter

- [../docs/ANDROID-RELEASE.md](../docs/ANDROID-RELEASE.de.md) — Release über Google Play, Upload-Schlüssel, Zertifikat, Etikett, Einstellungen in GitHub und Play; lokal signieren
- [docs/CI.md](docs/CI.de.md) — Continuous Integration, Testarten, Abhängigkeiten und Lieferkette
- [docs/SECURITY.md](docs/SECURITY.de.md) — Datenschutz, Netz, Daten auf dem Gerät, Manipulationsschutz
- [docs/MODULES.md](docs/MODULES.de.md) — Module und ihre Grenzen
- [docs/TALKBACK-CHECKLIST.md](docs/TALKBACK-CHECKLIST.de.md) — Durchgang mit TalkBack am Gerät: Hauptabläufe, erwartete Ansagen, Ergebnistabelle
- [INVARIANTEN.md](INVARIANTEN.md) — Regeln, die Tests festhalten
- [docs/outbox.md](docs/outbox.de.md) — Offline-Ausgang: Reihenfolge, Konflikte, Idempotenz
