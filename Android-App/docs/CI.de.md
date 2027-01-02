# CI, Tests und Abhängigkeiten

*Deutsch · [English](CI.md)*

Was die Android-Läufe prüfen, wie die Tests aufgeteilt sind und wie Abhängigkeiten aktualisiert werden. Einstieg: [README.md](../README.de.md).

## Continuous Integration

`.github/workflows/android.yml` im Wurzelverzeichnis des Repositories läuft auf
jedem Push, der `Android-App/` berührt. Der Job `build` macht nacheinander:

1. Wrapper und Gradle-Prüfsumme prüfen
2. `testDebugUnitTest :core-model:test` samt Bildschirmfotos (`verifyRoborazziDebug`,
   ohne eingecheckte Referenzen `recordRoborazziDebug`)
3. Testabdeckung über alle Module (Kover: `koverXmlReportApp koverVerifyApp`, Untergrenze
   `COVERAGE_MIN` in `build.gradle.kts`; sie darf steigen, nie sinken), dann Room-Schema eingecheckt?
4. `assembleRelease bundleRelease`, dann die Download-Grösse für arm64 aus dem Bundle
   (`.github/scripts/android/bundle-size.py`: alles ausser den Bibliotheken der anderen ABIs, die Play
   je Gerät abtrennt). Mehr als 3 % über der Referenz von `main` (Actions-Cache) ist rot; ein Push auf
   `main` legt die neue Referenz ab.
5. `:app:lintRelease` (Warnungen sind Fehler) und `detekt` (Baseline leer), dann
   `-PcomposeCompilerReports=true composeStabilityCheck`: in den Feature-Modulen kein instabiler Parameter
   und kein nicht überspringbares Composable, ausser was `config/compose-stability-exceptions.txt` mit
   Begründung nennt
6. Rückstand der Abhängigkeiten melden (`tools/versions-check.py`)
7. Mutationstests: `:core-security:pitest :core-network:pitest :core-offline:pitest :core-data-sync:pitest :core-auth:pitest :core-data:pitest :core-data-remote:pitest :core-state:pitest :core-data-collection:pitest :core-data-share:pitest :core-ui-state:pitest`
   (`build-logic/…/Mutation.kt`); rot unter der Schwelle im Build-Skript des
   Moduls, die Punktzahl steht in der Zusammenfassung des Laufs
   (schreibt die pitest-Aufgabe selbst). In core-offline laufen nur die JVM-Tests (Room-
   und SQLCipher-Tests brauchen Robolectric). In core-data-sync mutiert pitest den Ausgang
   (ohne den WorkManager-Worker) und führt nur dessen reine JVM-Tests aus
   (`targetTests` im Build-Skript): Die übrigen Tests brauchen Robolectric oder den
   Testserver, beides läuft in den pitest-Minions nicht. Die Schnittstellen zum Server
   sind dort Proxys (`ServerSenderTest`), der Ausgang liegt im Speicher (`OutboxBench`).
   In core-data mutiert pitest die gemeinsamen Regeln der Repositories (`data.repository`) und die
   Sitzungssignale (`data.session`) und führt nur `RepositoryRulesTest` aus, der weder Robolectric
   noch einen Testserver braucht. Token-Ablage und Serververtrauen prüfen in core-data-remote die
   Robolectric-Tests; ihre Gegenproben stehen im Kopf. In core-data-remote mutiert pitest nur `safeCall`
   (bis zur Abspaltung Teil von `data.repository`) und führt nur `SafeCallTest` aus; die übrigen Tests
   des Moduls brauchen Robolectric oder den Testserver.
   In core-state, core-data-collection, core-data-share und core-ui-state mutiert pitest das ganze
   Modul mit der Schwelle 80 %; Tests mit Robolectric oder Testserver stehen dort unter `excludedTests`.

Der Job `incremental-build` misst daneben einen inkrementellen Debug-Build nach einer Änderung in
`core-ui`, die dessen ABI nicht berührt (`.github/scripts/android/incremental-build-time.sh`): Der zweite
Lauf muss den Konfigurations-Cache wiederverwenden und unter der Grenze im Workflow bleiben (90 s,
ein erster Wert, nach den ersten Läufen auf den gemessenen Wert mit Reserve zu setzen). Lokal misst
dasselbe `gradle-profiler --benchmark --scenario-file tools/performance/incremental-core-ui.scenarios`.
Konfigurations- und Build-Cache sind in `gradle.properties` an; ein Problem mit dem Konfigurations-Cache
bricht den Build ab (`problems=fail`), nur `resolveLockedClasspaths` ist ausdrücklich ausgenommen.

Die Schritte selbst stehen als Skripte unter `.github/scripts/android/` und
`.github/scripts/release/`; Web-App/test/ops/ci-scripts.test.js und
`tools/release-paths.test.js` führen sie mit Stellvertretern aus. Die Python-Prüfungen
(`manifest-check.py`, `release-check.py`, `checksum-compare.py`) haben ihre Tests daneben
(`tools/*.test.js`); sie laufen ohne Gradle im Job `contract`.

Der Job `changes` (dorny/paths-filter) entscheidet mit einer Pfadliste für Push
und Pull-Request, ob der Lauf etwas zu tun hat; Etiketten und Läufe
von Hand bauen immer. Gemeinsame Schritte (JDK, Gradle-Wrapper, Gradle mit nur
lesendem Cache) stehen in `.github/actions/android-setup`.

Die Test- und Lint-Berichte
hängen als Artefakt am Lauf (auch bei rotem Lauf — gerade dann werden sie gebraucht).

Das Release-APK liegt nur einen Tag unsigniert im Artefakt `apk-unsigniert`: Die App kommt nur
über Google Play. Das APK eines Baus wird geprüft (Manifest, R8, 16-KB-Ausrichtung), aber weder
signiert noch veröffentlicht; die
Releases bis zur Umstellung am 17.12.2026 tragen noch APK-Anhänge, neue Releases nur einen
Eintrag ohne Anhang. Der frühere Link `…/releases/latest/download/BrickInventory.apk` endet
seither mit 404.

**Veröffentlichen:** auf dem gewünschten Stand von `main`

```
git tag android-v2026.12.17 origin/main
git push origin android-v2026.12.17
```

Der Lauf zum Etikett baut, signiert das Bundle zur Probe mit einem Wegwerfschlüssel und prüft
Bundle und APK; danach startet `android-release.yml` **aus `main`**, signiert das Bundle mit dem
Upload-Schlüssel (nach Freigabe in der Environment `release`), prüft es, bescheinigt seine
Herkunft, liefert es in Google Play ein und legt den Release-Eintrag an. Was dafür in GitHub und
Play eingestellt sein muss, steht in `docs/ANDROID-RELEASE.md`.

Signiert wird in `android-signing.yml` (Job *Bundle signieren*), der nur das unsignierte Bundle
aus dem Baulauf bekommt, geprüft gegen dessen Prüfsumme, und keinen Projektcode ausführt (nur
`.github/scripts/release`, kein Gradle; `jarsigner` aus dem JDK des Runners). Echt signiert nur
`android-release.yml`, das immer in der Fassung von `main` läuft: Die Environment `release` lässt
nur den Zweig `main` zu, ein Etikett mit eigenem Workflow bekommt keinen Schlüssel. Die vier
Secrets `UPLOAD_KEYSTORE_BASE64`, `UPLOAD_KEYSTORE_PASSWORT`, `UPLOAD_KEY_ALIAS` und
`UPLOAD_KEY_PASSWORT` liegen in `release`, ebenso `PLAY_SERVICE_ACCOUNT_JSON` (Pflicht); der
App-Signaturschlüssel liegt nur bei Google Play und offline beim Inhaber. Danach prüft *Bundle
und APK prüfen* ohne Schlüssel, dass das Bundle nicht das App-Zertifikat trägt, und das APK
desselben Baus; erst dann liefert `play` ein — erneut nach Freigabe.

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
`core-security` (Keystore) und laufen im CI-Job `device-tests` auf einem Emulator mit API 34.
Der Job `device-matrix` führt die Gerätetests von `core-security`, `core-offline` und
`core-data-sync` (Keystore, verschlüsselter Bestand, Bestandssperre, Ausgang) zusätzlich auf
API 30 (minSdk) und API 36 aus; lokal `./gradlew :core-security:pixel6Api30DebugAndroidTest`.

Jeder Bereich hat `@Preview`s seiner Bildschirme (Inhalt, leer, lädt, Fehler) in
`src/debug`; Roborazzi fotografiert jede Vorschau (build-logic,
`PreviewScreenshotConvention`), die Referenzen liegen in `<bereich>/src/test/screenshots`.
Neu aufnehmen: `./gradlew :feature-…:recordRoborazziDebug`. `PreviewGoldensTest` hält
Vorschauen und Bilder im Gleichschritt.

Alle Referenzen auf einmal nimmt der Workflow `Android-App` auf (manuell starten mit
`screenshots: true` auf dem Zweig, nie auf `main`); der Job `screenshots-commit` checkt sie
dort ein. Diesen Push macht der `GITHUB_TOKEN`, und der startet keine Workflows: Die
Pflichtprüfungen des Pull-Requests laufen erst mit dem nächsten eigenen Commit. Von Hand
gestartete Läufe (`workflow_dispatch`) zählen für die Merge-Regel von `main` nicht.

Das Baseline Profile (`app/src/release/generated/baselineProfiles/baseline-prof.txt`)
erzeugt das Modul `baselineprofile` auf einem Emulator, den Gradle anlegt:
`./gradlew :app:generateBaselineProfile`. Ohne Server nimmt es nur den Start auf; für die
Reiter Server und Zugang als Argumente mitgeben
(`-Pandroid.testInstrumentationRunnerArguments.server=https://…`, ebenso `user`, `password`
und `fingerprint`: der SHA-256 des Wurzelschlüssels in Hex, wenn der Server eine eigene CA
hat). Mit Server nimmt der Generator den ersten Start mit Anmeldung, die Hauptreiter, Blättern und Suchen in der
Galerie, ein Set-Detail und dessen Teileliste, die Wunschliste, die Gutscheine, die Einstellungen und den Scanner auf
und bricht ab, wenn ein Schritt seine Seite nicht erreicht.
`startup-prof.txt` daneben enthält nur den Kaltstart mit der Galerie: Sie ordnet den Code im APK, und was die anderen
Reiter brauchen, risse den Start auseinander. Der Generator meldet sich deshalb an, bevor er den Start aufnimmt.
Die eingecheckte Fassung ist von Hand gesetzt (Start, Anmeldung, Hauptreiter), bis ein
Lauf mit Emulator sie ersetzt. Das macht jede Nacht der Workflow
`android-baseline-profile.yml`: Er startet im Runner einen eigenen Testserver (Postgres als
Dienst, Web-App aus `Web-App/`, davor Caddy mit einer CA nur für `10.0.2.2` aus
`.github/scripts/android/test-ca.sh`), legt mit `Web-App/scripts/ops/profile-account.js` ein Wegwerfkonto mit
Beispielsammlung an – Name und Passwort zufällig, nur in diesem Lauf –, nimmt das Profil auf,
legt es als Artefakt `baseline-profile` ab und schlägt es als Pull-Request auf dem Zweig
`baseline-profile/<basis>` vor. Geheimnisse oder Variablen im Repository braucht er nicht.

Im selben Modul liegen die Makrobenchmarks: Kalt- und Warmstart (`StartupBenchmark`,
`StartupTimingMetric`) und Bildzeiten beim Blättern durch eine Galerie mit 600 Sets samt Bildern und
beim Öffnen eines Set-Details (`GalleryScrollBenchmark`, `FrameTimingMetric`), dazu Kaltstart (erstes Bild und vollständig
gezeichnet, `ReportDrawnWhen` in Galerie und Teilen), Blättern, Suchen und Wechsel der Sortierung mit grossem
Bestand, eine einzelne Änderung (`changeOnePart`) und der Speicher der geladenen Liste
(`partsListMemory`) (`LargeStockBenchmark`: 20 000 manuelle Teile). Den Bestand legt `profile-account.js` mit
`PROFILE_PARTS=20000` und `PROFILE_SETS=600` nur auf dem Wegwerf-Server an; kein Build der App trägt dafür eine Vorlage,
und `profile-server.sh` bricht ab, wenn das Konto weniger sieht. Sie teilen Anmeldung und Gerät mit dem
Generator (`AppSession.kt`) und laufen gegen den Build-Typ `benchmarkRelease`, also den
Release mit Profil. Der Workflow `android-benchmark.yml` misst sie wöchentlich, auf Abruf und bei
jedem Pull Request, der `core-data*`, `core-model`, `core-network`, `core-offline`, `core-state`, `core-ui`,
`core-ui-inventory`, `feature-*` oder `app` ändert, mit demselben Testserver. `baselineprofile/benchmark-gate.json` legt fest, was rot ist: eine Kennzahl mehr als 15 %
über dem Median der letzten drei grünen Läufe auf `main` (Verlauf im Actions-Cache, ein Pull Request
liest ihn nur). Ein kleiner fester Spielraum gilt immer, weil die Bildüberzüge um null liegen, wo ein Prozentsatz
nichts erlaubt. Ist der Verlauf leer, treten eingecheckte Referenzwerte mit grösserem Spielraum (50 %) an seine
Stelle, und jede Kennzahl hat eine absolute Grenze, die immer gilt. Eine Kennzahl ohne Verlauf und ohne eingecheckten
Wert wird nur mit ihrer Grenze verglichen, und der Lauf sagt das als Warnung. Dazu kommt das Verhältnis Kaltstart mit
grossem Bestand zu Kaltstart ohne Bestand (höchstens 1,5). Lokal: `./gradlew :baselineprofile:pixel6Api34ProfileBenchmarkReleaseAndroidTest
-Pandroid.testInstrumentationRunnerArguments.androidx.benchmark.enabledRules=Macrobenchmark`.

**Warum Teile und Minifiguren ohne Paging 3 laden.** Die beiden Listen kommen ganz aus der Ablage,
und nur die sichtbaren Zeilen werden gezeichnet (`LazyColumn`/`LazyVerticalGrid` mit Schlüssel und
Inhaltstyp). Paging 3 aus Room wurde geprüft und verworfen:

- Die Reihenfolge muss der des Servers und des PDF gleichen (deutsche ICU-Kollation, `PartsOrder.kt`).
  SQLCipher hat keine ICU-Kollation; ein `ORDER BY` in Room sortierte Umlaute anders als die Web-App.
- Die Teileliste gruppiert nach Farbe mit Kopfzeilen und mischt Teile aus Sets mit eigenen Teilen;
  Konto-, Lagerort- und Tabellenansicht kommen als ganze Antwort vom Server (`AccountView`), nicht als
  Seiten aus Room. Seitenweise hiesse das: zwei Quellen je Liste und Gruppengrenzen über Seiten hinweg.
- Die Sortierung rechnet je Text einmal einen Kollationsschlüssel und behält ihn (`PartsSorter`), statt die Texte je Paar zu vergleichen.

Ob das bei 20 000 Zeilen reicht, misst `LargeStockBenchmark` (Kaltstart mit dem Bestand in Room und
Blättern durch die Teileliste, eine Änderung, Speicher) gegen `baselineprofile/benchmark-gate.json`.
Eine Änderung dekodiert nur ihre Zeile (`IncrementalList`); danach wird die Teileliste mit den behaltenen Schlüsseln neu
sortiert, und gar nicht, wenn nur der Abgleich beginnt oder endet (`LastArranged`). Reisst die Speichergrenze, ist
Paging für die Teileliste der nächste Schritt.

- Jede Gegenprobe steht im Kopf ihres Tests: was kaputt gemacht wurde und welcher
  Test rot war. `core-security`, `core-network`, `core-offline`, `core-data-sync`,
  `core-auth`, `core-data` (`data.repository`, `data.session`), `core-data-remote` (`safeCall`),
  `core-data-collection`, `core-data-share`, `core-state` und `core-ui-state` prüft zusätzlich pitest
  mit einer Schwelle (in den vier zuletzt genannten 80 %).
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
Code STEHT, nicht ob sie wirkt. Es gibt nur noch einen: `NetworkSecurityTest`
(`core-data/src/test`) liest die Netzwerk-Sicherheitskonfiguration, die kein Werkzeug
prüft. Struktur (Dateien, Abhängigkeiten, Verbote) prüfen detekt, Lint und
`moduleEdgesCheck`. Compose-Bildschirme, Navigation und DataStore laufen mit Robolectric und
der Compose-Testregel auf der JVM und bekommen Verhaltenstests.

Faustregel: Was sich aufrufen lässt, bekommt einen Verhaltenstest. Die Frage lohnt
sich auch, wo es schwer scheint: Was schwer prüfbar ist, ist
meistens nicht zu kompliziert, sondern nur mit etwas verwoben, das es nicht
braucht. `errorTextId()` und die Bereichsquelle des `OfflineStore` sind
beides Beispiele dafür.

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
