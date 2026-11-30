# Release und Signatur

Wie ein signiertes Release entsteht: Schlüssel, Etikett, Zertifikat und Prüfsummen. Für den Bau im Alltag genügt [README.md](../README.md).

## Signiert oder nicht

`assembleRelease` signiert, **wenn** die vier Werte gesetzt sind
(`BRICK_KEYSTORE_PFAD`, `BRICK_KEYSTORE_PASSWORT`, `BRICK_KEY_ALIAS`,
`BRICK_KEY_PASSWORT`) — als Umgebungsvariable oder als Gradle-Property in
`~/.gradle/gradle.properties`. Fehlen sie, entsteht wie bisher ein
**unsigniertes** APK, das Android nicht installiert; der Bau scheitert
deswegen aber nicht.

Wie der Schlüsselspeicher erzeugt und hinterlegt wird, steht weiter unten
unter *Release signieren*.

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
