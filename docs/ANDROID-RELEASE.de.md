# Android-Release

*Deutsch · [English](ANDROID-RELEASE.md)*

Die eine Quelle für Signatur und Veröffentlichung der App: Teil 1 sind die
Einstellungen in GitHub und Google Play, die nur der Inhaber setzen kann; Teil 2 beschreibt
Schlüssel, Etikett, Zertifikat und Prüfsummen.

**Verteilung: Google Play und die freie Fassung.** Play signiert die ausgelieferte App mit dem
App-Signaturschlüssel (Play App Signing); die CI signiert das Bundle **nur** mit dem
Upload-Schlüssel (Schritt 6) und liefert es über die Android Publisher API ein (Schritt 7). Daneben
baut `android-release.yml` aus demselben Commit die **freie Fassung** ohne Google-Dienste
(`-Pdistribution=foss`), signiert sie mit einem **eigenen** Schlüssel (`FOSS_*` in `release`, nie dem
Upload-Schlüssel), bescheinigt sie (`android-foss-attestation.yml`) und hängt sie als **einzige
Datei** an die GitHub-Release des Etiketts. Ohne ihren Schlüssel entfällt dieser Teil. Einrichten und Ablauf: `docs/RELEASING.md`;
Nachbau: `docs/REPRODUCIBLE-BUILDS.md`. Der App-Signaturschlüssel liegt nie bei GitHub: Der Server vertraut
dieser Signatur über die Key Attestation des Schrittschutzes; wer ihn in GitHub erbeutete,
signierte Updates, die Server und Geräte annehmen. Die App installiert keine Updates selbst.
Begründung der Sicherheitsentscheide: `docs/SECURITY-DESIGN.md`, „Android: resilience“.

**Zertifikat auf den Geräten:** Play signiert die App mit dem eigenen, von Google erzeugten
App-Signaturschlüssel (SHA-256 `A9:AE:57:70:…:DD:0F`, seit 23.11.2026). Der frühere eigene
Schlüssel (`A5:1F:F2:F4:…:AF:06`) trug nur die APKs von GitHub. Beide stehen in
`Android-App/tools/release-certificate.sha256`; das Bundle darf keinen der beiden tragen. Der
Server nimmt Passkeys und den Geräteschlüssel des Schrittschutzes nur von Apps an, deren
Zertifikat er kennt: Beide Werte sind aus dieser Datei in jeden Server eingebaut (`npm run lint`
hält die erzeugte Kopie daran); `PASSKEY_ANDROID_CERTIFICATES` ergänzt weitere.

## Umstellung vom 17.12.2026 (einmal, für den Inhaber)

Was sich ändert und was dafür einmal zu tun ist. Alles Weitere steht in den Schritten unten.

**Neu nötig (sonst bricht der Release ab):**

1. `PLAY_SERVICE_ACCOUNT_JSON` als Secret in der Environment `release` (Schritt 7). Bisher blieb
   es ohne das Secret bei einem Hinweis; jetzt ist Play der einzige Weg und der Job `play`
   bricht ohne es ab.
2. Die App existiert in der Play Console, die erste Fassung ist von Hand hochgeladen; Play App
   Signing ist aktiv (Schritt 7.5 und 7.6). Play nutzt den von Google erzeugten Schlüssel
   `A9:AE:57:70:…:DD:0F`, nicht den früheren eigenen (bewusst so belassen, 17.12.2026).
3. Die vier `UPLOAD_*`-Secrets in `release` (Schritt 6) mit dem Keystore des in der Play Console
   registrierten Upload-Schlüssels (`F6:F2:E3:8E:…:20:34`); fehlt dieser Keystore, in der Play
   Console *Zurücksetzung anfordern* und einen neuen registrieren.
4. Auf den Servern nichts: Beide Zertifikate sind eingebaut. Eine Zeile
   `PASSKEY_ANDROID_CERTIFICATES` mit diesen beiden Werten kann weg. Den ersten Wert aus
   `release-certificate.sha256` streichen, sobald niemand mehr die GitHub-Fassung nutzt, danach
   in `Web-App` `node scripts/generate/generate-app-certificates.js` ausführen.

**Löschen (wird nicht mehr gelesen):**

- Environment **`release-beschreibung`** samt den Secrets `BESCHREIBUNG_SCHLUESSEL` und
  `BESCHREIBUNG_PASS` (*Settings → Environments → release-beschreibung → Delete*), ebenso ein
  übrig gebliebenes `BESCHREIBUNG_SCHLUESSEL` in `release`. Den privaten Beschreibungsschlüssel
  ausserhalb des Repositorys kann der Inhaber vernichten.
- In `release` die Secrets `KEYSTORE_BASE64`, `KEYSTORE_PASSWORT`, `KEY_ALIAS`, `KEY_PASSWORT`
  (App-Signaturschlüssel), falls noch vorhanden, und gleichnamige Repository-Secrets.
- Die Variablen `ANDROID_SIGNIERWEG`, `ANDROID_AAB_SCHLUESSEL` und `ANDROID_SIGNING_STRICT`.
- Im Tag-Ruleset (Schritt 2) das Muster `signiert-*`; vorhandene Vorab-Releases `signiert-…`
  können gelöscht werden (sie waren nur Eingang für den Lauf).

**Bestehende GitHub-Releases mit APK** bleiben unverändert (unveränderlich). „Latest“ ist
immer die neueste Release der Web-App, und die trägt kein APK; der frühere feste Link
`…/releases/latest/download/BrickInventory.apk` endet darum mit 404 statt mit einer
veralteten Fassung. Wer ältere APK-Releases ganz entfernen will, löscht sie von Hand
(*Releases → … → Delete*); das Etikett bleibt durch das Ruleset geschützt.

**Wer die App aus GitHub installiert hat:** Die GitHub-APKs tragen den früheren eigenen
Schlüssel, die Play-Fassung den von Google. Android nimmt sie darum nicht als Update an: Die
GitHub-Fassung deinstallieren und die App aus Play installieren, danach neu anmelden und das
Server-Zertifikat erneut bestätigen. Die Sammlung liegt auf dem Server und bleibt; verloren
gehen nur Anmeldung, wartende Offline-Änderungen (vorher synchronisieren lassen) und der
Zwischenspeicher auf dem Gerät.

## Teil 1: Einstellungen in GitHub und Google Play

Signiert und eingeliefert wird die App nur von `.github/workflows/android-release.yml`, und
zwar in der Fassung, die auf `main` liegt. Der Lauf startet von selbst, sobald der Baulauf
(`Android-App`) zu einem Etikett `android-v…` grün ist, oder von Hand unter *Actions →
Android release → Run workflow* (Zweig `main`, Eingabe: das Etikett). Das Etikett liefert nur
Daten: das unsignierte Bundle (und das APK zur Prüfung) aus seinem Baulauf, geprüft gegen die
Prüfsummen, die der Baulauf gemessen hat. Ein Etikett mit verändertem Workflow kommt an keinen
Schlüssel heran.

Diese Einstellungen kann nur ein Administrator des Repositorys setzen. Der Workflow prüft sie
über die API und signiert nicht, wenn eine fehlt.

**Kurz: Was nur der Inhaber tun kann**

| Schritt | Was | Wo |
| --- | --- | --- |
| 1 | `release` nur für `main`, Pflichtprüfer, *Wait timer* mindestens 30 Minuten (solange es keinen zweiten Prüfer gibt), *Prevent self-review* sobald es einen gibt | Settings → Environments |
| 2, 3 | Tag-Ruleset; Bypass-Listen leeren (main: niemand; Etiketten: nur *Repository admin*) | Settings → Rules → Rulesets |
| 5 | Lesetoken `REGELN_LESETOKEN` für die Bypass-Prüfung | Developer settings, Environment `release` |
| 6 | Eigenen Upload-Schlüssel erzeugen, bei Google Play registrieren, als `UPLOAD_*` in `release` | lokal, Play Console, Environment `release` |
| 7 | App in der Play Console, Play App Signing, Dienstkonto, `PLAY_SERVICE_ACCOUNT_JSON` in `release` | Google Cloud, Play Console, Environment `release` |

### 0. Schutz der Environments auf einen Blick

Von hier aus (Workflow, Agent) lassen sich die Environments nicht lesen; der Inhaber prüft
sie unter *Settings → Environments* und stellt sie so ein:

| Environment | Wer nutzt sie | *Required reviewers* | *Deployment branches and tags* | *Allow administrators to bypass* |
| --- | --- | --- | --- | --- |
| `release` | `android-release.yml` (Bundle signieren, in Play einliefern, Release-Eintrag) | der Inhaber (`addict85`), später zusätzlich eine zweite Person mit *Prevent self-review* | **Selected**, genau eine Regel: Zweig `main` | **aus** |
| `docker-hub` | `docker-publish.yml` (Images) | der Inhaber | **Selected**, genau eine Regel: Zweig `main` | **aus** |
| `etikett` | `android-tag.yml` (Knopf „Set the tag“) | der Inhaber (empfohlen; der Knopf signiert nichts, setzt aber das Etikett, das einen Release anstösst) | **Selected**, genau eine Regel: Zweig `main` | **aus** |

- **Keine Regel für Etiketten `android-v*`** in diesen Environments: Alle Jobs laufen von
  `main` aus (der Release startet als `workflow_run` auf `main`, das Etikett liefert nur
  Daten). Eine Etikett-Regel liesse die Workflow-Fassung eines Etiketts an die Schlüssel. Der
  Signierlauf prüft das über die API und bricht ab, wenn `release` etwas anderes als
  `branch:main` erlaubt. Etiketten schützt das Tag-Ruleset (Schritt 2): `android-v*` legen
  nur Administratoren an.
- *Allow administrators to bypass* **aus** überall: Sonst ginge ein erbeutetes Admin-Konto
  ohne Freigabe an die Schlüssel. Der Signierlauf prüft es für `release`.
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
2. Eine frühere Regel für das Etikett `android-v*` **entfernen**.
3. *Add deployment branch or tag rule* → *Ref type: Branch* → `main`.
   Danach steht dort genau eine Regel: Zweig `main`.
4. *Required reviewers*: mindestens eine Person.
5. *Prevent self-review*: empfohlen **an**, sobald eine zweite Person unter *Required
   reviewers* steht (Vier-Augen-Prinzip). Solange der Inhaber allein veröffentlicht, ist es
   aus; dann *Wait timer* auf mindestens 30 Minuten setzen: Ein Lauf aus einem erbeuteten
   Konto steht so eine halbe Stunde sichtbar an (Mail von GitHub), bevor er an den
   Upload-Schlüssel oder an Play kommt, und lässt sich abbrechen. Ohne beides warnt der
   Signierlauf („Selbstfreigabe“), signiert aber nach der Freigabe.
6. *Allow administrators to bypass configured protection rules*: **aus**.
7. Unter *Environment secrets* liegen genau `UPLOAD_KEYSTORE_BASE64`, `UPLOAD_KEYSTORE_PASSWORT`,
   `UPLOAD_KEY_ALIAS`, `UPLOAD_KEY_PASSWORT` (Schritt 6), `FOSS_KEYSTORE_BASE64`,
   `FOSS_KEYSTORE_PASSWORD`, `FOSS_KEY_ALIAS`, `FOSS_KEY_PASSWORD` (freie Fassung, freiwillig,
   `docs/RELEASING.md`), `REGELN_LESETOKEN` (Schritt 5) und
   `PLAY_SERVICE_ACCOUNT_JSON` (Schritt 7). Andere (`KEYSTORE_*`, `KEY_*`,
   `BESCHREIBUNG_SCHLUESSEL`) **löschen**; der Workflow liest sie nicht.
8. *Environment variables* (optional): `ANDROID_UPLOAD_ZERT_SHA256` (Schritt 6), `PLAY_TRACK`
   und `PLAY_STATUS` (Schritt 7).

### 2. Tag-Ruleset für `android-v*` und `apk-neuste`

*Settings → Rules → Rulesets → New ruleset → New tag ruleset*

1. Name: `Android-Etiketten`, *Enforcement status*: **Active**.
2. *Target tags → Add target → Include by pattern*: `android-v*` und `apk-neuste`, dazu `v*` für
   die Releases der Web-App (`docs/RELEASING.md`)
   (`signiert-*` wird nicht mehr gebraucht).
3. *Bypass list*: nur die Rolle **Repository admin** (wer Fassungen veröffentlicht), kein
   anderer Akteur. Ohne sie könnte niemand ein Etikett anlegen; jeder weitere Eintrag
   (eine App, ein Team) lässt den Lauf abbrechen (Schritt *Rulesets ohne Umgehung*).
4. Regeln: **Restrict creations**, **Restrict updates**, **Restrict deletions**.

Damit setzt nur ein Administrator ein Etikett, und keines lässt sich auf einen anderen Commit
umhängen oder löschen. Der Workflow signiert ohnehin nur Commits, die auf `main` liegen. Er
liest das Ruleset vor dem Signieren über die API (Schritt *main und Etiketten sind
geschützt*): Trifft kein aktives Tag-Ruleset mit *Restrict creations*, *Restrict updates* und
*Restrict deletions* das Etikett, signiert er nicht. Ein Ruleset im Modus *Evaluate* zählt nicht.

`apk-neuste` bleibt im Ruleset: Die Release ist eingefroren (Stand 2.11.2026), sehr alte
Fassungen der App fragten dort nach; das Etikett soll niemand umhängen.

### 3. Was bleibt wie bisher

- Ruleset für `main`: *Require a pull request*, *Require status checks*
  (Android-App, Sicherheit), *Block force pushes*. Die *Bypass list* ist **leer**, auch
  ohne Administratoren: Sonst ginge ein Push an Review und CI vorbei. Der Lauf bricht ab,
  sobald ein Ruleset für `main` einen Bypass-Akteur hat.
- *Settings → General → Releases → Immutable releases*: an. Die Release-Einträge tragen keinen
  Anhang mehr, aber auch ein Eintrag soll sich nach dem Anlegen nicht still ändern lassen.
- Repository-Secrets mit den Namen der Environment-Secrets: keine (löschen, falls noch vorhanden).

### 4. Knopf „Android: set tag“ (Environment `etikett`)

Ohne eigenes Repository setzt der Workflow `android-tag.yml` das Etikett.
Er braucht ein persönliches Token: Etiketten, die das eingebaute `GITHUB_TOKEN`
setzt, starten keinen Bau, und das Ruleset aus Schritt 2 lässt nur Admins
`android-v…` anlegen.

Das Token kann Etiketten setzen und damit einen Release anstossen; es braucht keinen
Prüfer. Darum so kurzlebig wie möglich: *Expiration* 7 bis 30 Tage statt 90, und
nach einem Verdacht sofort widerrufen. Signiert und eingeliefert wird trotzdem erst nach den
Freigaben in `release`. Wer kein ablaufendes Token pflegen will, legt stattdessen eine eigene
GitHub App an (*Developer settings → GitHub Apps*, Recht *Contents: Read and write*, nur dieses
Repository) und holt im Workflow mit `actions/create-github-app-token` ein Token, das nach einer
Stunde verfällt; in der Environment `etikett` liegen dann App-ID und privater Schlüssel statt
`ETIKETT_TOKEN`, und die App steht im Tag-Ruleset (Schritt 2) in der *Bypass list*.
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
     Freigaben in `release` bleiben bei dir.
   - *Environment secrets → Add secret*: Name `ETIKETT_TOKEN`, Wert das Token.
3. Läuft das Token ab, ein neues anlegen und das Secret ersetzen.

### 5. Lesetoken für die Bypass-Prüfung (`REGELN_LESETOKEN`)

Die Bypass-Liste eines Rulesets zeigt die API nur, wer Rulesets bearbeiten darf; das
eingebaute `GITHUB_TOKEN` sieht sie nicht. Der Lauf bricht dann ab („Umgehung nicht lesbar“),
statt eine unsichtbare Liste für leer zu halten.

1. *Developer settings → Fine-grained tokens → Generate new token*: Name
   `BrickInventory Regeln lesen`, nur dieses Repository, *Repository permissions →
   Administration*: **Read-only** (sonst nichts), *Expiration* höchstens 90 Tage.
2. In der Environment `release` als Secret `REGELN_LESETOKEN` ablegen.
3. Läuft es ab, bricht der nächste Release-Lauf mit „Umgehung nicht lesbar“ ab: neues Token
   anlegen und das Secret ersetzen.

### 6. Upload-Schlüssel für das App-Bundle (Pflicht)

Google Play signiert die App mit dem App-Signaturschlüssel neu und kennt vom Entwickler nur den
**Upload-Schlüssel**. Ein eigener Upload-Schlüssel heisst: Geht er verloren oder wird er
gestohlen, setzt Google ihn zurück, und der App-Schlüssel bleibt unberührt.

Pflicht: Ohne die vier `UPLOAD_*`-Secrets bricht *Bundle signieren* mit „Upload-Schlüssel
fehlt“ ab. Einen Rückfall auf den App-Schlüssel gibt es nicht; *Bundle und APK prüfen* bricht
ab, wenn das Bundle das Zertifikat aus `tools/release-certificate.sha256` trägt.

1. Lokal erzeugen: `keytool -genkeypair -keystore upload.jks -alias upload -keyalg RSA -keysize 4096 -validity 10000`.
2. In der Play Console unter *App-Integrität → App-Signatur* als Upload-Schlüssel registrieren
   (`keytool -export -rfc -keystore upload.jks -alias upload -file upload.pem`).
3. Variable `ANDROID_UPLOAD_ZERT_SHA256` (empfohlen) = der SHA-256-Fingerabdruck des
   Zertifikats (`keytool -list -v -keystore upload.jks`, Doppelpunkte gleichgültig). Ist sie
   gesetzt, bricht *Bundle signieren* ab, wenn das Bundle ein anderes Zertifikat trägt — ein
   vertauschter Schlüsselspeicher zeigt sich dann im Lauf, nicht erst als Ablehnung in Play.
4. In der Environment `release` die Secrets `UPLOAD_KEYSTORE_BASE64` (Base64 von
   `upload.jks`, siehe Teil 2), `UPLOAD_KEYSTORE_PASSWORT`, `UPLOAD_KEY_ALIAS`,
   `UPLOAD_KEY_PASSWORT` anlegen.

### 7. Google Play: einliefern (`PLAY_SERVICE_ACCOUNT_JSON`, Pflicht)

Der Job `play` in `android-release.yml` liefert das bescheinigte Bundle (Prüfsumme des
Signierjobs) über die Android Publisher API ein. Er holt nur die Release-Skripte von `main`,
keinen Projektcode und keine Drittaktion. Ohne das Secret bricht er ab („PLAY_SERVICE_ACCOUNT_JSON
is missing“): Play ist der einzige Weg zu den Geräten, ein grüner Lauf ohne Einlieferung wäre
irreführend. Vor dem Hochladen liest er alle Tracks: Liegt der versionCode nicht über dem
höchsten in Play, verwirft er die Bearbeitung; liegt genau dieser Code schon im Ziel-Track,
ist es eine Wiederholung und er liefert nichts erneut ein.

1. Google Cloud: Projekt anlegen, *Google Play Android Developer API* aktivieren,
   Dienstkonto ohne Rollen anlegen, JSON-Schlüssel herunterladen.
2. Play Console → *Nutzer und Berechtigungen*: die Adresse des Dienstkontos einladen,
   für diese App „Apps für Test-Tracks veröffentlichen“ (später auch Produktion).
3. Secret `PLAY_SERVICE_ACCOUNT_JSON` = der ganze JSON-Inhalt, in der Environment `release`.
   Die heruntergeladene Datei danach löschen.
4. Variablen (optional): `PLAY_TRACK` (Vorgabe `internal`), `PLAY_STATUS` (Vorgabe `completed`:
   direkt eingereicht; eine neue App nimmt nur Entwürfe an, dort `draft` setzen).
5. Die **erste** Fassung einer neuen App lädt der Inhaber von Hand in der Play Console hoch
   (`app-release.aab` aus dem Artefakt `bundle-signiert` eines Release-Laufs, der bis *Bundle
   und APK prüfen* grün war); erst danach nimmt die API Bundles an. Paketname:
   `ch.brickinventoryapp`.
6. App-Signatur: Play App Signing ist mit einem von Google erzeugten Schlüssel aktiv
   (`A9:AE:57:70:…:DD:0F`). Dessen SHA-256 steht in `release-certificate.sha256`, und
   jeder Server trägt ihn von dort. Den früheren eigenen Schlüssel offline
   sichern (zwei Datenträger, getrennt); er wird nur noch gebraucht, falls je wieder eine
   GitHub-Fassung signiert werden müsste.

Play-Console-Arbeit, die keine Schnittstelle abnimmt (Store-Eintrag, Datensicherheit,
Testende): `Android-App/PLAYSTORE.md`.

### Ablauf eines Release

Schreibe zuerst den Abschnitt der neuen Fassung in `Android-App/CHANGELOG.md` und `CHANGELOG.de.md`: Weder der
GitHub-Release noch Google Play bekommt von selbst ein «Was ist neu»; den Text für Play trägst du in der Play Console ein.

Im Browser: *Actions → Android: set tag → Run workflow* (Zweig `main`),
Name eintragen, z. B. `android-v2026.12.17.1`. Danach die Jobs in `release` freigeben. Nur das
Etikett setzen, **keine Release von Hand anlegen**: Der Lauf legt den Eintrag selbst an und
bricht ab, wenn eine Release des Etiketts einen Anhang trägt.

Oder mit Git (z. B. im Codespace):

```
git tag android-v2026.12.17 origin/main
git push origin android-v2026.12.17
```

1. `Android-App` baut das Etikett (ohne Secrets), signiert das Bundle zur Probe mit einem
   Wegwerfschlüssel und prüft Bundle und APK.
2. `Android release` startet aus `main`, prüft Etikett, Commit auf `main`, Regeln von `main`,
   das Tag-Ruleset, die Lückenprüfung und die Prüfsummen der Übergabe.
3. Freigabe in `release`: *Bundle signieren* (Upload-Schlüssel), danach ohne Schlüssel *Bundle
   und APK prüfen* und die Herkunftsbescheinigung.
4. Freigabe in `release`: `play` liefert in den Track `PLAY_TRACK` ein.
5. Freigabe in `release`: `release` legt den Release-Eintrag ohne Anhang an.
6. In die Produktion hebt der Inhaber die Fassung in der Play Console
   (`docs/SECURITY-DESIGN.md`, „Holding window in Play“).

Startet `Android release` nicht von selbst (etwa weil der Baulauf neu gestartet wurde), ihn von
Hand mit dem Etikett anstossen. Das Artefakt `apk-unsigniert` des Baulaufs hält einen Tag; ist es
weg, ein neues Etikett setzen.

## Teil 2: Signatur und Release (lokal und in der CI)

Früher `Android-App/docs/RELEASE.md`; dort steht nur noch ein Verweis hierher.

Für den Bau im Alltag genügt [README.md](../Android-App/README.de.md).

### Lokal signieren (nur für eigene Geräte)

`assembleRelease` signiert, **wenn** die vier Werte gesetzt sind
(`BRICK_KEYSTORE_PATH`, `BRICK_KEYSTORE_PASSWORD`, `BRICK_KEY_ALIAS`,
`BRICK_KEY_PASSWORD`) — als Umgebungsvariable oder als Gradle-Property in
`~/.gradle/gradle.properties`. Fehlen sie, entsteht ein **unsigniertes** APK, das Android nicht
installiert; der Bau scheitert deswegen aber nicht. Ein gesetzter Pfad ohne Datei bricht ihn ab. Das ist der Weg für einen eigenen Bau auf
eigenen Geräten, nicht für eine Verteilung: Mit einem eigenen Schlüssel signiert, ist es eine
andere App als die aus Play (kein Update in beide Richtungen, und der Server nimmt ihren
Geräteschlüssel für heikle Schritte nicht an, weil die Key Attestation eine fremde Signatur
nennt).

Das Buildskript liest die Werte aus ZWEI Quellen, in dieser Reihenfolge —
Umgebungsvariable zuerst, dann Gradle-Property:

| Umgebungsvariable         | Gradle-Property         |
|---------------------------|-------------------------|
| `BRICK_KEYSTORE_PATH`     | `brickKeystorePath`     |
| `BRICK_KEYSTORE_PASSWORD` | `brickKeystorePassword` |
| `BRICK_KEY_ALIAS`         | `brickKeyAlias`         |
| `BRICK_KEY_PASSWORD`      | `brickKeyPassword`      |

Die deutschen Namen früherer Fassungen (`BRICK_KEYSTORE_PFAD`, `BRICK_KEYSTORE_PASSWORT`,
`BRICK_KEY_PASSWORT` bzw. `brickKeystorePfad`, `brickKeystorePasswort`, `brickKeyPasswort`)
gelten als Ausweichnamen weiter; der englische Name gewinnt, wenn beide gesetzt sind.

#### Schlüsselspeicher erzeugen (einmalig)

```
keytool -genkeypair -v -keystore brick.jks -alias brickinventory \
  -keyalg RSA -keysize 2048 -validity 10000
```

DIE DATEI GEHÖRT NICHT INS REPOSITORY und braucht eine Sicherungskopie
ausserhalb des Rechners. Geht sie verloren, lässt sich eine damit installierte App
nie wieder aktualisieren — Android nimmt Updates nur mit demselben Schlüssel
an.

#### Lokal: einmal hinterlegen

In `C:\Users\<name>\.gradle\gradle.properties` (Linux/macOS:
`~/.gradle/gradle.properties`):

```
brickKeystorePath=C:/schluessel/brick.jks
brickKeystorePassword=…
brickKeyAlias=brickinventory
brickKeyPassword=…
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
$env:BRICK_KEYSTORE_PATH = "C:\schluessel\brick.jks"
$env:BRICK_KEYSTORE_PASSWORD = "…"
$env:BRICK_KEY_ALIAS = "brickinventory"
$env:BRICK_KEY_PASSWORD = "…"
.\gradlew assembleRelease
```

### In der CI

Der Upload-Schlüsselspeicher ist eine Binärdatei und wird als Base64 hinterlegt:

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes("upload.jks")) | Set-Clipboard
```

Die Environment `release` lässt **nur den Zweig `main`** zu (keine Etikett-Regel), mit
Pflichtprüfer; Schritt für Schritt in Teil 1. Signiert wird aus `android-release.yml` in der
Fassung von `main`; die Jobs *Bundle signieren*, `play` und `release` warten je auf ein Ja. Der
Signierjob liest die Regeln über die API und signiert nicht, wenn ein Pflichtprüfer fehlt oder
mehr als `main` zugelassen ist.

| Secret (Environment `release`) | Inhalt |
| --- | --- |
| `UPLOAD_KEYSTORE_BASE64`   | Base64 des Upload-Schlüsselspeichers (Schritt 6) |
| `UPLOAD_KEYSTORE_PASSWORT` | dessen Passwort |
| `UPLOAD_KEY_ALIAS`         | `upload` |
| `UPLOAD_KEY_PASSWORT`      | Passwort des Schlüssels |
| `REGELN_LESETOKEN`         | Lesetoken für die Bypass-Prüfung (Schritt 5) |
| `PLAY_SERVICE_ACCOUNT_JSON` | JSON-Schlüssel des Dienstkontos (Schritt 7) |

| Variable | Inhalt |
| --- | --- |
| `ANDROID_UPLOAD_ZERT_SHA256` | SHA-256 des Upload-Zertifikats (empfohlen, Schritt 6) |
| `PLAY_TRACK` | Ziel-Track, Vorgabe `internal` |
| `PLAY_STATUS` | Vorgabe `completed`, für eine neue App `draft` |

Der Job *Bundle signieren* holt nur die Release-Skripte (kein Projektcode, kein Gradle),
schreibt den Upload-Schlüsselspeicher nach `$RUNNER_TEMP`, signiert damit das Bundle mit
`jarsigner` und gibt nur das Ergebnis weiter (Artefakt `bundle-signiert`, 90 Tage). Fehlt der
Upload-Schlüssel, wird der Lauf rot, statt mit einem anderen Schlüssel zu signieren.

Wer `contents: write` hat, kann eine ältere Release wieder als „Latest“ markieren; das ändert
nichts an dem, was Play an die Geräte gibt. Schreibrecht trotzdem nur an wenige Personen,
Zwei-Faktor-Pflicht für die Organisation und fein granulierte Token mit Ablaufdatum statt
klassischer PATs mit `repo`-Scope.

#### Was ein Etikett vor dem Signieren erfüllen muss (sec17)

`android-release.yml` bricht ab, statt zu signieren, wenn eine dieser Bedingungen fehlt;
die Meldung nennt jeweils die Einstellung:

- **Etikett:** Es gibt `refs/tags/android-v…`, es zeigt auf den gebauten Commit, und
  dieser liegt auf `main`; die Prüfsummen bezeugt der Job *Handover to signing*
  des Baulaufs (ohne Projektcode).
- **Environment `release`:** mindestens ein Pflichtprüfer, nur der Zweig `main` und *Allow
  administrators to bypass* **aus** (`can_admins_bypass: false`). *Prevent self-review* aus
  ergibt nur eine Warnung („Selbstfreigabe“), ausser ein *Wait timer* von mindestens 30 Minuten
  steht: Solange der Inhaber allein veröffentlicht, wäre eine harte Bedingung eine Sperre jedes
  Release.
- **Keine Umgehung:** Kein Ruleset für `main` hat einen Bypass-Akteur; bei den Etiketten
  nur die Rolle *Repository admin*. Gelesen mit `REGELN_LESETOKEN` (Schritt 5).
- **`main` geschützt per Ruleset** (Settings → Rules → Rulesets → New branch ruleset,
  Ziel `main`): *Require a pull request before merging*, *Require status checks to
  pass* (Android-App, Sicherheit) und *Block force pushes*. Gelesen wird
  `GET /repos/{repo}/rules/branches/main`; klassische Branch Protection allein zählt
  dort nicht.
- **Sicherheitslauf grün:** Der Job `Trivy (Android-Abhängigkeiten)` in `security.yml`
  muss für genau den Commit des Etiketts grün sein (läuft bei jedem Push auf `main`).
  Ist er noch nicht fertig, `Android release` danach von Hand mit dem Etikett starten.
  Ausnahmen nur mit Grund und Frist in `.github/trivy-android.ignore`.

Etiketten bauen ohne Gradle-Cache aus anderen Läufen und mit leerem
Gradle-Benutzerverzeichnis; den Cache schreibt sonst nur der Baujob. Die Herkunft des
signierten Bundles bescheinigt `.github/workflows/android-attestation.yml`; `play` liefert nur
die Datei mit der Prüfsumme ein, die der Signierjob ausgab.

#### Release-Zertifikat

Die App auf den Geräten ist — nach Play App Signing — mit dem Zertifikat

    SHA-256 a9ae57703d66cd7760f9691132fce467ff5bb899b1b832e5463bd61cc0ddfd0f

signiert (`Android-App/tools/release-certificate.sha256`, die mit `# play` markierte Zeile; derselbe Wert steht im Text jedes
Release-Eintrags). Er ist die Referenz für die Key Attestation am Server und für die Prüfung
*Bundle und APK prüfen*: Das eingelieferte Bundle darf dieses Zertifikat **nicht** tragen
(`tools/release-check.py bundle`), sonst läge der App-Schlüssel in der CI. Prüfen auf einem
Gerät: In der Play Console unter *App-Integrität → App-Signatur* steht derselbe
SHA-256-Fingerabdruck des App-Signaturzertifikats; ein installiertes APK zeigt ihn mit
`apksigner verify --print-certs` (Zeile „certificate SHA-256 digest“).

Herkunft des eingelieferten Bundles (Artefakt `bundle-signiert` des Release-Laufs):
`gh attestation verify app-release.aab --repo addict85/BrickInventory
--signer-workflow addict85/BrickInventory/.github/workflows/android-attestation.yml`.
Releases bis zur Umstellung tragen die bescheinigten APK-Anhänge (Aussteller derselbe Workflow,
bei sehr alten noch `android-bescheinigung.yml`).

Vor dem Einliefern prüft der Job *Bundle und APK prüfen* (`release-verify.sh`) mit Werkzeugen und
Daten des gebauten Commits, ohne Schlüssel:

- **Zertifikat:** wie oben — das Bundle trägt ein Upload-, nie das App-Zertifikat.
- **APK desselben Baus** (nur geprüft, nie signiert oder veröffentlicht): exportierte Komponenten
  und Berechtigungen (`manifest-check.py`), was R8 entfernt hat (`apk-check.py`) und die
  16-KB-Ausrichtung der nativen Bibliotheken (`apk-alignment.py`).
- **Fassung:** prüft `play` gegen Play selbst (Teil 1, Schritt 7); ein Etikett auf einem älteren
  Commit von `main` geht so nicht als neuste Fassung hinaus. Zwei Etiketten laufen nacheinander
  (`concurrency: android-release-newest`).
- **Prüfsumme des Baus:** Der Baujob misst das unsignierte APK und Bundle gleich nach
  `assembleRelease bundleRelease`, bevor Lint und weitere Gradle-Läufe Projektcode ausführen;
  signiert wird nur genau dieses Bundle (bezeugt vom Job *Handover to signing*).
- **Schlüsselrotation:** Der App-Signaturschlüssel liegt bei Play; eine Rotation geht über die
  Play Console (*App-Signaturschlüssel upgraden*) und braucht danach einen neuen Eintrag in
  `tools/release-certificate.sha256` (die Markierung `# play` dorthin versetzen) und `node scripts/generate/generate-app-certificates.js` in
  `Web-App`. Zuerst die Web-App veröffentlichen: Ein Server ohne den neuen Wert nimmt weder die
  Passkeys noch den Geräteschlüssel der neuen App an.

**Restrisiko:** Der Upload-Schlüssel und das Play-Dienstkonto liegen als Environment-Secrets bei
GitHub. Wer die Environment-Regeln ändern kann (Administrator) oder eine Freigabe erschleicht,
kann damit ein Bundle signieren und in einen Test-Track einliefern; Play signiert es mit dem
App-Schlüssel, in die Produktion kommt es erst über den Inhaber in der Play Console
(Haltefenster, `docs/SECURITY-DESIGN.md`). Den Upload-Schlüssel setzt Google auf Antrag zurück; den
App-Schlüssel erreicht über GitHub niemand.
