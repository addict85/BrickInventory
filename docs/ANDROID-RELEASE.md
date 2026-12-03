# Android-Release

Die eine Quelle für Signatur und Veröffentlichung der App: Teil 1 sind die
Einstellungen in GitHub, die nur ein Administrator setzen kann; Teil 2 beschreibt
Schlüssel, Etikett, Zertifikat und Prüfsummen.

## Teil 1: Einstellungen in GitHub

Signiert und veröffentlicht wird die App nur noch von
`.github/workflows/android-release.yml`, und zwar in der Fassung, die auf `main`
liegt. Der Lauf startet von selbst, sobald der Baulauf (`Android-App`) zu einem
Etikett `android-v…` grün ist, oder von Hand unter *Actions → Android-Release →
Run workflow* (Zweig `main`, Eingabe: das Etikett). Das Etikett liefert nur noch
Daten: das unsignierte APK aus seinem Baulauf, geprüft gegen die Prüfsummen, die
der Baulauf gemessen hat. Ein Etikett mit verändertem Workflow kommt an keinen
Schlüssel heran.

Diese Einstellungen kann nur ein Administrator des Repositorys setzen. Der
Workflow prüft sie über die API und signiert nicht, wenn eine fehlt.

**Kurz: Was nur der Inhaber tun kann**

| Schritt | Was | Wo |
| --- | --- | --- |
| 1, 2 | *Prevent self-review* in `release` und `release-beschreibung` einschalten, sobald es eine zweite Person als Pflichtprüfer gibt (bis dahin nur eine Warnung) | Settings → Environments |
| 3, 4 | Bypass-Listen leeren (main: niemand; Etiketten: nur *Repository admin*) | Settings → Rules → Rulesets |
| 6 | Lesetoken `REGELN_LESETOKEN` für die Bypass-Prüfung anlegen | Developer settings, Environment `release` |
| 7 | Offline signieren einrichten (`ANDROID_SIGNIERWEG=offline`), danach die Signier-Secrets löschen | Settings → Variables, Environment `release` |
| 8 | Eigenen Upload-Schlüssel für das App-Bundle erzeugen und bei Google Play registrieren | lokal, Play Console |

### 0. Schutz der vier Environments auf einen Blick

Von hier aus (Workflow, Agent) lassen sich die Environments nicht lesen; der Inhaber prüft
sie unter *Settings → Environments* und stellt sie so ein:

| Environment | Wer nutzt sie | *Required reviewers* | *Deployment branches and tags* | *Allow administrators to bypass* |
| --- | --- | --- | --- | --- |
| `release` | `android-release.yml` (signieren, veröffentlichen) | der Inhaber (`addict85`), später zusätzlich eine zweite Person mit *Prevent self-review* | **Selected**, genau eine Regel: Zweig `main` | **aus** |
| `release-beschreibung` | `android-signing.yml`, Job `describe` | der Inhaber | **Selected**, genau eine Regel: Zweig `main` | **aus** |
| `docker-hub` | `docker-publish.yml` (Image und Caddy-Image) | der Inhaber | **Selected**, genau eine Regel: Zweig `main` | **aus** |
| `etikett` | `android-tag.yml` (Knopf „Etikett setzen“) | der Inhaber (empfohlen; der Knopf signiert nichts, setzt aber das Etikett, das einen Release anstösst) | **Selected**, genau eine Regel: Zweig `main` | **aus** |

- **Keine Regel für Etiketten `android-v*`** in diesen Environments: Alle vier Jobs laufen
  von `main` aus (der Release startet als `workflow_run` auf `main`, das Etikett liefert nur
  Daten). Eine Etikett-Regel liesse die Workflow-Fassung eines Etiketts an die Schlüssel. Der
  Signierlauf prüft das über die API und bricht ab, wenn `release` etwas anderes als
  `branch:main` erlaubt. Etiketten schützt das Tag-Ruleset (Schritt 3): `android-v*` legen
  nur Administratoren an.
- *Allow administrators to bypass* **aus** in allen vier: Sonst ginge ein erbeutetes
  Admin-Konto ohne Freigabe an die Schlüssel. Der Signierlauf prüft es für `release` und
  `release-beschreibung`.
- Secrets nur als *Environment secrets*, gleichnamige *Repository secrets* löschen: Der
  aufgerufene Signier-Workflow bekommt die Environment-Secrets nur mit `secrets: inherit`
  im Aufruf (ohne die Zeile kam `REGELN_LESETOKEN` leer an, Lauf vom 3.12.2026); die
  zizmor-Ausnahme dort ist beabsichtigt, und gleichnamige Repository-Secrets darf es nicht geben.
- Prüfen ohne Oberfläche (mit einem Token, das die Environments lesen darf):
  `gh api repos/addict85/BrickInventory/environments/<name> --jq '{rules: .protection_rules, branches: .deployment_branch_policy}'`
  und `gh api repos/addict85/BrickInventory/environments/<name>/deployment-branch-policies --jq '.branch_policies'`
  — erwartet: ein `required_reviewers`-Eintrag mit dem Inhaber, `can_admins_bypass: false`,
  `custom_branch_policies: true` und genau `{"name": "main", "type": "branch"}`.

### 1. Environment `release` auf `main` beschränken

*Settings → Environments → release*

1. *Deployment branches and tags*: **Selected branches and tags**.
2. Die bisherige Regel für das Etikett `android-v*` **entfernen**.
3. *Add deployment branch or tag rule* → *Ref type: Branch* → `main`.
   Danach steht dort genau eine Regel: Zweig `main`.
4. *Required reviewers*: mindestens eine Person (wie bisher).
5. *Prevent self-review*: empfohlen **an**, sobald eine zweite Person unter *Required
   reviewers* steht (Vier-Augen-Prinzip). Solange der Inhaber allein veröffentlicht, ist es
   aus; der Signierlauf warnt dann („Selbstfreigabe“), signiert aber nach der Freigabe.
6. *Allow administrators to bypass configured protection rules*: **aus**.
7. Unter *Environment secrets* liegen bis zur Umstellung auf das Offline-Signieren
   (Schritt 7) `KEYSTORE_BASE64`, `KEYSTORE_PASSWORT`, `KEY_ALIAS`, `KEY_PASSWORT`.
   Das Secret `BESCHREIBUNG_SCHLUESSEL` hier **löschen**, sobald Schritt 2 erledigt ist.

### 2. Neue Environment `release-beschreibung` mit eigener Passphrase

Der Schlüssel der Fassungsbeschreibung liegt getrennt vom APK-Schlüssel, in einem
eigenen Job und verschlüsselt mit einer eigenen Passphrase.

1. Den bisherigen privaten Schlüssel (`beschreibung.pem`, ausserhalb des
   Repositorys) mit einer neuen, langen Passphrase verschlüsseln:

   ```
   openssl pkey -in beschreibung.pem -aes256 -out beschreibung-verschluesselt.pem
   ```

   Die Datei muss mit `-----BEGIN ENCRYPTED PRIVATE KEY-----` beginnen.
2. *Settings → Environments → New environment* → Name `release-beschreibung`.
3. *Deployment branches and tags*: **Selected branches and tags**, eine Regel:
   Zweig `main`.
4. *Required reviewers*: mindestens eine Person; *Allow administrators to bypass*
   **aus**; *Prevent self-review* wie oben (empfohlen an, sonst Warnung).
5. *Environment secrets*:
   - `BESCHREIBUNG_SCHLUESSEL`: der Inhalt von `beschreibung-verschluesselt.pem`
   - `BESCHREIBUNG_PASS`: die Passphrase aus Schritt 1
6. `beschreibung.pem` (unverschlüsselt) danach sicher löschen; die verschlüsselte
   Fassung und die Passphrase getrennt aufbewahren.

Der öffentliche Schlüssel in `core-resources/src/main/res/raw/beschreibungs_schluessel.pem`
bleibt, wie er ist.

Seit 12.11.2026 trägt die Beschreibung nur noch diese Signatur; der APK-Schlüssel
signiert keine Beschreibung mehr. Fehlt eines der beiden Secrets, bricht *Beschreibung
signieren* ab, statt ein Release ohne gültige Beschreibung zu veröffentlichen. Die
Beschreibung gilt **7 Tage**: Spätestens wöchentlich ein Etikett setzen (notfalls auf
denselben Commit), sonst meldet die App „veraltet oder manipuliert“.

### 3. Tag-Ruleset für `android-v*` und `apk-neuste`

*Settings → Rules → Rulesets → New ruleset → New tag ruleset*

1. Name: `Android-Etiketten`, *Enforcement status*: **Active**.
2. *Target tags → Add target → Include by pattern*: `android-v*`, `signiert-*` und `apk-neuste`.
3. *Bypass list*: nur die Rolle **Repository admin** (wer Fassungen veröffentlicht), kein
   anderer Akteur. Ohne sie könnte niemand ein Etikett anlegen; jeder weitere Eintrag
   (eine App, ein Team) lässt den Lauf abbrechen (Schritt *Rulesets ohne Umgehung*).
4. Regeln: **Restrict creations**, **Restrict updates**, **Restrict deletions**.

Damit setzt nur ein Administrator ein Etikett, und keines lässt sich auf einen
anderen Commit umhängen oder löschen. Der Workflow signiert ohnehin nur Commits,
die auf `main` liegen. Er liest das Ruleset vor dem Signieren über die API (Schritt
*Etiketten sind geschützt*): Trifft kein aktives Tag-Ruleset mit *Restrict creations*,
*Restrict updates* und *Restrict deletions* das Etikett, signiert er nicht. Ein
Ruleset im Modus *Evaluate* zählt nicht.

`apk-neuste` bleibt im Ruleset, obwohl der Workflow es nicht mehr beschreibt: Die
Release ist eingefroren (Stand 2.11.2026; *Immutable releases* lässt keinen Anhang
mehr ersetzen), und ältere installierte Fassungen fragen dort noch nach. Ab dem
ersten Etikett nach `android-v2026.11.12.1` gilt der feste Link
<https://github.com/addict85/BrickInventory/releases/latest/download/BrickInventory.apk>:
Jede Release kommt in einem Schritt mit allen Anhängen und wird „Latest“. Eine vor
der Umstellung installierte App braucht das Update einmal von Hand.

### 4. Was bleibt wie bisher

- Ruleset für `main`: *Require a pull request*, *Require status checks*
  (Android-App, Sicherheit), *Block force pushes*. Die *Bypass list* ist **leer**, auch
  ohne Administratoren: Sonst ginge ein Push an Review und CI vorbei. Der Lauf bricht ab,
  sobald ein Ruleset für `main` einen Bypass-Akteur hat.
- *Settings → General → Releases → Immutable releases*: an.
- Repository-Secrets mit den Namen der Environment-Secrets: keine (löschen, falls
  noch vorhanden).

### 5. Knopf „Android-Etikett setzen“ (Environment `etikett`)

Ohne eigenes Repository setzt der Workflow `android-tag.yml` das Etikett.
Er braucht ein persönliches Token: Etiketten, die das eingebaute `GITHUB_TOKEN`
setzt, starten keinen Bau, und das Ruleset aus Schritt 3 lässt nur Admins
`android-v…` anlegen.

Das Token kann Etiketten setzen und damit einen Release anstossen; es braucht keinen
Prüfer. Darum so kurzlebig wie möglich: *Expiration* 7 bis 30 Tage statt 90, und
nach einem Verdacht sofort widerrufen. Signiert wird trotzdem erst nach den Freigaben
in `release` und `release-beschreibung`. Wer kein ablaufendes Token pflegen will,
legt stattdessen eine eigene GitHub App an (*Developer settings → GitHub Apps*,
Recht *Contents: Read and write*, nur dieses Repository) und holt im Workflow mit
`actions/create-github-app-token` ein Token, das nach einer Stunde verfällt; in der
Environment `etikett` liegen dann App-ID und privater Schlüssel statt `ETIKETT_TOKEN`,
und die App steht im Tag-Ruleset (Schritt 3) in der *Bypass list*.
Der Workflow ist heute auf das Token eingerichtet.

1. *Profilbild → Settings → Developer settings → Personal access tokens →
   Fine-grained tokens → Generate new token*.
   - Name `BrickInventory Etikett`, *Expiration* höchstens 30 Tage.
   - *Repository access*: **Only select repositories** → `addict85/BrickInventory`.
   - *Permissions → Repository permissions → Contents*: **Read and write**
     (sonst nichts).
   - *Generate token* und den Wert kopieren.
2. *Settings → Environments → New environment* → Name `etikett`.
   - *Deployment branches and tags*: **Selected**, eine Regel: Branch `main`.
   - *Required reviewers*: **keine**. Der Knopf setzt nur das Etikett; die
     Freigaben mit den Signierschlüsseln (`release`, `release-beschreibung`)
     bleiben bei dir.
   - *Environment secrets → Add secret*: Name `ETIKETT_TOKEN`, Wert das Token.
3. Läuft das Token ab, ein neues anlegen und das Secret ersetzen.

### 6. Lesetoken für die Bypass-Prüfung (`REGELN_LESETOKEN`)

Die Bypass-Liste eines Rulesets zeigt die API nur, wer Rulesets bearbeiten darf; das
eingebaute `GITHUB_TOKEN` sieht sie nicht. Der Lauf bricht dann ab („Umgehung nicht lesbar“),
statt eine unsichtbare Liste für leer zu halten.

1. *Developer settings → Fine-grained tokens → Generate new token*: Name
   `BrickInventory Regeln lesen`, nur dieses Repository, *Repository permissions →
   Administration*: **Read-only** (sonst nichts), *Expiration* höchstens 90 Tage.
2. In der Environment `release` als Secret `REGELN_LESETOKEN` ablegen.
3. Läuft es ab, bricht der nächste Release-Lauf mit „Umgehung nicht lesbar“ ab: neues Token
   anlegen und das Secret ersetzen.

### 7. Offline signieren (`ANDROID_SIGNIERWEG=offline`)

Der Release-Schlüssel gehört nicht als Secret zu GitHub: Wer die Environment `release` oder
einen Runner kompromittiert, signierte sonst Updates für jede installierte App. Offline
signiert der Inhaber auf dem eigenen Rechner (am besten mit dem Schlüssel auf einem
Hardware-Token), und der Lauf **prüft** nur: dass APK und Bundle genau die gebauten Dateien
sind (gleiche Einträge, gleiche Bytes), dass das APK das Zertifikat aus
`Android-App/tools/release-certificate.sha256` trägt und das Bundle den Upload-Schlüssel.

Einrichten: *Settings → Secrets and variables → Actions → Variables → New repository
variable* `ANDROID_SIGNIERWEG` = `offline`. Danach in der Environment `release` die Secrets
`KEYSTORE_BASE64`, `KEYSTORE_PASSWORT`, `KEY_ALIAS`, `KEY_PASSWORT` (und gegebenenfalls
`UPLOAD_*`) **löschen**. Ohne die Variable gilt im Übergang weiter `secret` (mit Warnung).

Je Release, nachdem *Android-Release* mit „Offline-Signatur fehlt“ abbricht (die
Zusammenfassung des Laufs nennt Baulauf und Prüfsummen):

```
gh run download <BAULAUF> -n apk-unsigniert -D unsigniert
sha256sum unsigniert/apk/release/app-release-unsigned.apk unsigniert/bundle/release/app-release.aab
# beide Werte mit der Zusammenfassung vergleichen; weichen sie ab: aufhören

# build-tools 37.0.0
zipalign -f -P 16 4 unsigniert/apk/release/app-release-unsigned.apk ausgerichtet.apk
apksigner sign --ks release.jks --ks-key-alias <alias> \
  --v1-signing-enabled false --v2-signing-enabled true --v3-signing-enabled true \
  --out BrickInventory.apk ausgerichtet.apk
apksigner verify --print-certs BrickInventory.apk   # SHA-256 wie in tools/release-certificate.sha256

cp unsigniert/bundle/release/app-release.aab app-release.aab
jarsigner -keystore upload.jks app-release.aab <upload-alias>

gh release create signiert-android-v2026.11.22 BrickInventory.apk app-release.aab \
  --target main --prerelease --latest=false --title "Signiert: android-v2026.11.22" \
  --notes "Offline signiert; nur Eingang für Android-Release, nicht installieren."
```

Dann *Actions → Android-Release → Run workflow* (Zweig `main`, das Etikett) und wie gewohnt
freigeben. Die Vorab-Release ist unveränderlich; ein zweiter Versuch heisst
`signiert-<Etikett>-2` (die neueste zählt). Ein Signierdienst in der Cloud (etwa Google Cloud
KMS über OIDC) ist nicht eingerichtet: Er erzeugt ein eigenes Zertifikat, und ein APK mit
anderem Zertifikat nehmen die installierten Apps nicht als Update an. Das ginge nur mit einer
Schlüsselrotation (APK Signature Scheme v3, `apksigner rotate`), die der Inhaber einmal offline
ausführen müsste.

Der Beschreibungsschlüssel (Schritt 2, eigene Environment) und die Herkunftsbescheinigung
(`android-attestation.yml`, schlüssellos über Sigstore) bleiben davon getrennt.

### 8. Upload-Schlüssel für das App-Bundle (`ANDROID_AAB_SCHLUESSEL=upload`)

Google Play signiert die App mit dem eigenen App-Signaturschlüssel neu und kennt vom
Entwickler nur den **Upload-Schlüssel**. Ein eigener Upload-Schlüssel heisst: Geht er verloren
oder wird er gestohlen, setzt Google ihn zurück, und der App-Schlüssel bleibt unberührt.

1. Lokal erzeugen: `keytool -genkeypair -keystore upload.jks -alias upload -keyalg RSA -keysize 4096 -validity 10000`.
2. In der Play Console unter *App-Integrität → App-Signatur* als Upload-Schlüssel registrieren
   (`keytool -export -rfc -keystore upload.jks -alias upload -file upload.pem`).
3. Variable `ANDROID_AAB_SCHLUESSEL` = `upload`; Variable `ANDROID_UPLOAD_ZERT_SHA256` = der
   SHA-256-Fingerabdruck des Zertifikats (`keytool -list -v -keystore upload.jks`). Der Lauf
   prüft das Bundle dagegen und bricht ab, wenn es den App-Schlüssel trägt.
4. Offline signiert der Inhaber das Bundle selbst damit (Schritt 7). Nur im Übergang
   (`secret`) liegen `UPLOAD_KEYSTORE_BASE64`, `UPLOAD_KEYSTORE_PASSWORT`, `UPLOAD_KEY_ALIAS`,
   `UPLOAD_KEY_PASSWORT` in der Environment `release`.

### 9. Google Play: automatisch einliefern (`PLAY_SERVICE_ACCOUNT_JSON`)

Der Job `play` in `android-release.yml` liefert nach dem GitHub-Release dasselbe signierte
Bundle (Prüfsumme des Signierjobs) über die Android Publisher API ein. Er hat keinen
Checkout und keine Drittaktion; ohne das Secret bleibt es bei einem Hinweis.

1. Google Cloud: Projekt anlegen, *Google Play Android Developer API* aktivieren,
   Dienstkonto ohne Rollen anlegen, JSON-Schlüssel herunterladen.
2. Play Console → *Nutzer und Berechtigungen*: die Adresse des Dienstkontos einladen,
   für diese App „Apps für Test-Tracks veröffentlichen“ (später auch Produktion).
3. Secret `PLAY_SERVICE_ACCOUNT_JSON` = der ganze JSON-Inhalt, in der Environment `release`.
4. Variablen (optional): `PLAY_TRACK` (Vorgabe `internal`), `PLAY_STATUS` (Vorgabe `completed`:
   direkt eingereicht; eine neue App nimmt nur Entwürfe an, dort `draft` setzen).
5. Die **erste** Fassung einer neuen App lädt der Inhaber von Hand in der Play Console hoch
   (Anhang `app-release.aab` des Artefakts `BrickInventory-bundle`); erst danach nimmt die
   API Bundles an. Paketname: `ch.brickinventoryapp`.
6. App-Signatur: *Vorhandenen App-Signaturschlüssel verwenden* und den bisherigen
   Release-Schlüssel per PEPK hochladen — sonst tragen GitHub-APK und Play-Fassung
   verschiedene Signaturen und lassen sich nicht gegenseitig aktualisieren.

### Ablauf eines Release

Im Browser: *Actions → Android-Etikett setzen → Run workflow* (Zweig `main`),
Name eintragen, z. B. `android-v2026.11.12.1`. Danach die Läufe in `release`
und `release-beschreibung` freigeben. Nur das Etikett setzen, **keine Release von Hand anlegen**: Eine
veröffentlichte Release ist unveränderlich und nimmt das APK nicht mehr an.

Oder mit Git (z. B. im Codespace):

```
git tag android-v2026.11.12 origin/main
git push origin android-v2026.11.12
```

1. `Android-App` baut das Etikett (ohne Secrets) und probesigniert.
2. `Android-Release` startet aus `main`, prüft Etikett, Commit auf `main`, Regeln
   von `main`, das Tag-Ruleset, die Lückenprüfung und die Prüfsummen der Übergabe.
3. Freigabe in `release` (APK signieren), dann in `release-beschreibung`
   (Beschreibung signieren), dann prüfen, bescheinigen, und nach einer letzten
   Freigabe in `release` veröffentlichen.

Startet `Android-Release` nicht von selbst (etwa weil der Baulauf neu gestartet
wurde), ihn von Hand mit dem Etikett anstossen.

## Teil 2: Signatur und Release (lokal und in der CI)

Früher `Android-App/docs/RELEASE.md`; dort steht nur noch ein Verweis hierher.

Wie ein signiertes Release entsteht: Schlüssel, Etikett, Zertifikat und Prüfsummen. Für den Bau im Alltag genügt [README.md](../Android-App/README.md).

### Signiert oder nicht

`assembleRelease` signiert, **wenn** die vier Werte gesetzt sind
(`BRICK_KEYSTORE_PFAD`, `BRICK_KEYSTORE_PASSWORT`, `BRICK_KEY_ALIAS`,
`BRICK_KEY_PASSWORT`) — als Umgebungsvariable oder als Gradle-Property in
`~/.gradle/gradle.properties`. Fehlen sie, entsteht wie bisher ein
**unsigniertes** APK, das Android nicht installiert; der Bau scheitert
deswegen aber nicht.

Wie der Schlüsselspeicher erzeugt und hinterlegt wird, steht weiter unten
unter *Release signieren*.

### Release signieren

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

#### Schlüsselspeicher erzeugen (einmalig)

```
keytool -genkeypair -v -keystore brick.jks -alias brickinventory \
  -keyalg RSA -keysize 2048 -validity 10000
```

DIE DATEI GEHÖRT NICHT INS REPOSITORY und braucht eine Sicherungskopie
ausserhalb des Rechners. Geht sie verloren, lässt sich eine installierte App
nie wieder aktualisieren — Android nimmt Updates nur mit demselben Schlüssel
an. Neu installieren hiesse deinstallieren, und damit wären die lokalen Daten
weg.

#### Lokal: einmal hinterlegen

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

#### Lokal: nur für eine Sitzung

PowerShell:

```powershell
$env:BRICK_KEYSTORE_PFAD = "C:\schluessel\brick.jks"
$env:BRICK_KEYSTORE_PASSWORT = "…"
$env:BRICK_KEY_ALIAS = "brickinventory"
$env:BRICK_KEY_PASSWORT = "…"
.\gradlew assembleRelease
```

#### GitHub Actions

Der Schlüsselspeicher ist eine Binärdatei und muss als Base64 hinterlegt
werden:

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes("brick.jks")) | Set-Clipboard
```

Die Environments `release` und `release-beschreibung` lassen **nur den Zweig
`main`** zu (keine Etikett-Regel), mit Pflichtprüfern; Schritt für Schritt in
Teil 1 oben. Signiert wird aus `android-release.yml` in der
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

#### Was ein Etikett vor dem Signieren erfüllen muss (sec17)

`android-release.yml` bricht ab, statt zu signieren, wenn eine dieser Bedingungen fehlt;
die Meldung nennt jeweils die Einstellung:

- **Etikett:** Es gibt `refs/tags/android-v…`, es zeigt auf den gebauten Commit, und
  dieser liegt auf `main`; die Prüfsummen bezeugt der Job *Übergabe an das Signieren*
  des Baulaufs (ohne Projektcode).
- **Environments `release` und `release-beschreibung`:** mindestens ein Pflichtprüfer,
  nur der Zweig `main` und *Allow administrators to bypass* **aus** (`can_admins_bypass: false`).
  *Prevent self-review* **an** (Fehler, nicht mehr Warnung: eine zweite Person prüft).
- **Keine Umgehung:** Kein Ruleset für `main` hat einen Bypass-Akteur; bei den Etiketten
  nur die Rolle *Repository admin*. Gelesen mit `REGELN_LESETOKEN` (Teil 1 oben, Schritt 6).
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

#### Release-Zertifikat und Fassung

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

#### Signierte Beschreibung, Prüfsumme des Baus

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

#### Beschreibungsschlüssel (sec11 H1)

Ein Schlüssel signiert Daten nur für einen Zweck: Der APK-Schlüssel signiert
APKs, die Beschreibung bekommt einen eigenen ECDSA-Schlüssel (P-256). Kennt die
App einen solchen Schlüssel (`core-resources/src/main/res/raw/description_key.pem`),
nimmt sie nur dessen Signatur an. Ist die Datei leer, nimmt sie keine Beschreibung an.

**Stand:** Eingerichtet (10.11.2026): ein Schlüssel in
`description_key.pem`. Das Secret `BESCHREIBUNG_SCHLUESSEL` gehört
verschlüsselt, mit eigener Passphrase `BESCHREIBUNG_PASS`, in die Environment
`release-beschreibung` (Umzug: Teil 1 oben). Ein Release ohne die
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

#### Prüfen, ob es geklappt hat

```
apksigner verify --print-certs BrickInventory.apk
```

Das Werkzeug liegt im Android SDK unter `build-tools/<version>/`.
