# CI, Tests und Abhängigkeiten

Was die Android-Läufe prüfen, wie die Tests aufgeteilt sind und wie Abhängigkeiten aktualisiert werden. Einstieg: [README.md](../README.md).

## Continuous Integration

`.github/workflows/android.yml` im Wurzelverzeichnis des Repositories läuft auf
jedem Push, der `Android-App/` berührt. Der Job `build` macht nacheinander:

1. Wrapper und Gradle-Prüfsumme prüfen
2. `testDebugUnitTest :core-model:test` samt Bildschirmfotos (`verifyRoborazziDebug`,
   ohne eingecheckte Referenzen `recordRoborazziDebug`)
3. Testabdeckung über alle Module (Kover: `koverXmlReportApp koverVerifyApp`, Untergrenze
   `COVERAGE_MIN` in `build.gradle.kts`; sie darf steigen, nie sinken), dann Room-Schema eingecheckt?
4. `assembleRelease bundleRelease`, danach `:app:lintRelease`
5. Warnungen der Test- und Release-Übersetzung zählen und Lint-Befunde zählen
   (Obergrenzen `compileWarnings`, `lintWarnings` in `tools/baselines.json`)
6. `detekt` gegen `config/detekt/baseline.xml`
7. Rückstand der Abhängigkeiten melden (`tools/versions-check.py`)
8. Mutationstests der Sicherheitsmodule: `:core-security:pitest :core-network:pitest`
   (`build-logic/…/Mutation.kt`); rot unter der Schwelle im Build-Skript des
   Moduls, die Punktzahl steht in der Zusammenfassung des Laufs
   (`tools/mutation-score.py`). core-data hat keinen pitest-Lauf: Die
   Robolectric-Tests laufen in pitest in Zeitüberschreitungen; Token-Ablage und
   Serververtrauen prüfen dort die Unit-Tests und die Gegenproben-Patches.

Die Schritte selbst stehen als Skripte unter `.github/scripts/android/` und
`.github/scripts/release/`; Web-App/test/ci-scripts.test.js und
`tools/release-paths.test.js` führen sie mit Stellvertretern aus.

Der Job `changes` (dorny/paths-filter) entscheidet mit einer Pfadliste für Push
und Pull-Request, ob der Lauf etwas zu tun hat; Etiketten, die Nacht und Läufe
von Hand bauen immer. Gemeinsame Schritte (JDK, Gradle-Wrapper, Gradle mit nur
lesendem Cache) stehen in `.github/actions/android-setup`.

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
Siehe `docs/ANDROID-RELEASE.md` (Teil 2, *Release signieren*).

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

- Zahlen, die nur sinken dürfen (Testfunktionen, die Quelltext lesen,
  Echtzeit-Warten, voll qualifizierte Namen, öffentliche Deklarationen,
  Warnungen, Lint), stehen in **einer** Datei: `tools/baselines.json`.
  `SourceRatchetTest` ist erst rot, wenn eine Zahl darüber steigt;
  `./gradlew :app:lowerBaselines` misst und schreibt niedrigere Werte zurück,
  nie höhere. Eine Grenze von null ist ein Verbot und steht im Test.
- `counter-checks/` enthält Patches, die etwas kaputt machen; der CI-Job
  `counter-checks` misst, dass der im Kopf genannte Test dann rot wird
  (`tools/counter-checks.py`). Patches gibt es nur für den Sicherheitskern
  (TLS und Pins, Keystore und Token-Tresor, Umgang mit dem Token, Step-up),
  höchstens 20 (`tools/counter-checks.py --check`); den Rest der Sicherheitsmodule prüft pitest.
  Jede andere Gegenprobe steht im Kopf ihres
  Tests: was kaputt gemacht wurde und welcher Test rot war. Ob alle Patches noch auf den Stand passen, prüft
  `python3 tools/counter-checks.py --check counter-checks` ohne Gradle in Sekunden
  (in der CI im Job `contract` bei jedem Push); einzelne Patches misst
  `python3 tools/counter-checks.py counter-checks <name>.patch …`.
- ViewModel- und Oberflächentests laufen im Takt: `PathServer.onTick()` antwortet
  ohne Netz im aufrufenden Faden und liest jede Antwort gegen das DTO der Methode.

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
braucht. `errorTextId()` und die Bereichsquelle des `OfflineStore` sind
beides Beispiele dafür.

Gemeinsame Helfer für die zweite Art stehen in `core-testing/…/Sources.kt` —
insbesondere `window()` (misst ZEILEN, nicht Zeichen) und `withoutComments()`.
`Sources.root` legt die Quellen aller Module zu einem Baum zusammen.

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
