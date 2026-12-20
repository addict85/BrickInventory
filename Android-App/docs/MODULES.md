# Module

Die Gradle-Module, ihr Paket und was sie dürfen. Die Kanten prüft `moduleEdgesCheck`.

## Module

Abhängigkeiten nur in diese Richtung: `app → feature-* → core-*`; kein Bereich
kennt einen anderen, ohne Ausnahme; was mehrere Bereiche zeigen, liegt im Kernmodul
`core-ui-inventory`. Die Regel steht einmal in
`build-logic/convention/src/main/kotlin/ch/brickinventoryapp/buildlogic/edges/ModuleEdges.kt`:
Die Aufgabe `moduleEdgesCheck` (an `check`, in der CI für alle Module) prüft die
Kanten aus den Build-Dateien gegen diese Regel; `ModuleEdges.withoutUi` verbietet Compose
in den Modulen unter dem Zustand schon beim Anwenden des Plugins. Die Regel selbst prüfen
Tabellentests (`build-logic/convention/src/test/.../ModuleEdgesTest.kt`); `./gradlew moduleEdgesCheck`
führt sie vor den Modulen aus.

Den gemeinsamen Android-Block setzen Konventions-Plugins aus `build-logic/`
(ein eigener Gradle-Bau, eingebunden in `settings.gradle.kts`, Plugin-IDs im
Versionskatalog). Ein Modulskript nennt nur seine Plugins, den Namespace, seine
Modulkanten und echte Zusatzabhängigkeiten:

| Plugin | setzt |
| --- | --- |
| `brickinventory.android.library` | `com.android.library`, compileSdk/minSdk aus `Sdk.kt`, Java und Kotlin 17 |
| `brickinventory.android.application` | dasselbe für `com.android.application`, dazu targetSdk, versionCode/-Name aus Git, Signatur aus der Umgebung und `BrickInventory.apk` (`AppRelease.kt`) |
| `brickinventory.android.unittests` | JVM-Tests ohne `isReturnDefaultValues` (Android ohne Robolectric wirft), voller Stack im Protokoll, Gruppe `unit-tests` |
| `brickinventory.android.compose` | Compose-Übersetzer, `buildFeatures.compose`, BOM und Gruppe `compose` |
| `brickinventory.android.hilt` | KSP, Hilt, `hilt-android` und `hilt-compiler` |
| `brickinventory.android.feature` | die vier oben, `core-ktx`, Navigation, Robolectric- und Compose-Testbibliotheken samt Testressourcen — ein Bereich |
| `brickinventory.detekt` | Aufgabe `detekt` (Regeln in `config/detekt/detekt.yml`, je Modul zusätzlich `config/detekt/modules/<modul>.yml`, z. B. die Importgrenze von `core-ui`; `baseline.xml` bleibt leer); kommt mit library/application/jvm.library |
| `brickinventory.jvm.library` | `org.jetbrains.kotlin.jvm`, Java und Kotlin 17, Testprotokoll, detekt — für `core-model`, `core-ui-state`, `core-contract` und `core-data-api` |
| `brickinventory.root` | im Wurzelprojekt: `docPathsCheck` (jede in INVARIANTEN.md und MODULES.md genannte Datei und jeder Test existiert), läuft mit `moduleEdgesCheck` |

Alle Konventionen übersetzen Kotlin mit `allWarningsAsErrors`: eine Warnung bricht den Bau; wo eine bleiben muss,
steht ein `@Suppress` mit Grund an der Stelle.

Modulkanten (`project(":…")`) trägt keine Konvention ein; sie stehen im Skript
des Moduls, die Konvention prüft sie nur. Ein SDK-Sprung ist eine Zeile in
`build-logic/convention/src/main/kotlin/ch/brickinventoryapp/buildlogic/Sdk.kt`.
`core-model`, `core-ui-state`, `core-contract` und `core-data-api` bleiben reines Kotlin (`brickinventory.jvm.library`);
`ModuleEdges.jvmOnly` lässt für sie `brickinventory.android.library` nicht zu.

| Modul | Paketstamm | Inhalt |
| --- | --- | --- |
| `core-model` | `ch.brickinventoryapp.model` | Fachtypen in `model.domain` (Beträge als `Money` in Zehntausendsteln, Zeitpunkte als `Instant`), `ErrorCode` und Anmeldekennungen des Servers, reine Regeln (Passwortlänge, `otpauthAddress`), `catchUnlessCancelled`, `Outcome` (`model.outcome`), Design und Helligkeit (`model.appearance`), `Message` (`model.text`), die Schnittstelle `AddressRules` (`model.address`), Zertifikatsfrage, Code- und rpId-Befund und die Schnittstelle des Anfrageschlüssels `RequestSigner` (`model.trust`), Preisalarm-Eingabe (`AlarmInput`) und BrickLink-Adressen (`model.address.BrickLinkUrls`), die Zeitquelle `Clock` (`model.time`) — reines Kotlin, ohne Android |
| `core-ui-state` | `ch.brickinventoryapp.uistate` | Zustand der Oberfläche ohne Compose: `Load`, `Operation`, `ErrorClass`, `ScrollMemory`, `ListView`, `ScannerOrigin`, Farb- und Kategorienamen; reines Kotlin, kennt nur `core-model`; Daten- und Wire-Schicht kennen es nicht |
| `core-contract` | `ch.brickinventoryapp.contract` | Wire-Format: Anfragen und Antworten des Servers (API v2) in `ContractSets.kt` usw. (eine Datei je OpenAPI-Tag; Pflichtfelder einer Antwort ohne Vorgabe, Testbauer `test…()` in testFixtures), erzeugt aus `Web-App/docs/openapi-v2.json` (`npm run contract` im Ordner `Web-App`, nie von Hand; Namen, Fachtypen und Rümpfe in `Web-App/scripts/generate/contract-kotlin-mapping.js`), abgeleitete Werte in `Supplements.kt`, unter `contract.mapping` die Abbildung auf die Fachtypen in `core-model`; reines Kotlin, kennt `core-model`, nicht umgekehrt; eingebunden nur von der Datenschicht (`ModuleEdges.wireMarker`: `core-data`, seine Bereichsmodule, `core-data-sync`, `core-data-share`) |
| `core-resources` | `ch.brickinventoryapp.resources` | Texte (de/en), Schriften, Bilder; `ch.brickinventoryapp.resources.R` und `errorCodeText` (welcher Text einen Fehlercode des Servers nennt); kennt nur `core-model` |
| `core-network` | `ch.brickinventoryapp.network` | Wächter-Interceptor (`ServerGuard`), Netzrichtlinie, Adress- und Bild-Host-Prüfung (für Bereiche, Sitzung und Zustand als `NetworkAddressRules` hinter `AddressRules` aus `core-model`; nur die Datenschicht und die App kennen `core-network`), Anfragebeweis mit dem Anfrageschlüssel über `RequestSigner` aus `core-model`; kennt weder Room noch Hilt noch `core-security` |
| `core-log` | `ch.brickinventoryapp.log` | `AppLog`, der einzige Schreiber nach Logcat, nur im Debug-Build. Eigenes Modul, weil die Sperre am `BuildConfig.DEBUG` eines Android-Moduls hängt (`core-model` bleibt reines Kotlin) und Tresor wie Datenschicht protokollieren, ohne die Netzregeln zu kennen; kennt kein anderes Modul |
| `core-security` | `ch.brickinventoryapp.security` | Token-Tresor im Keystore, Ablageschlüssel und verschlüsselte Ablagen, TLS-Vertrauen zum eigenen Server (Pins), Passkey-Regeln, der Anfrageschlüssel hinter `RequestSigner` (`core-model`); kennt weder Room noch Repositories noch `core-network` (`ModuleEdges.cores`) |
| `core-offline` | `ch.brickinventoryapp.offline` | Room samt Schema (`core-offline/schemas`, SQLCipher), Offlineablage, Ausgang und lokale Anwendung von Bearbeitungen, alles in Fachtypen; kennt weder Netz noch Repositories noch das Wire-Format |
| `core-data-api` | `ch.brickinventoryapp.dataapi` | Was die Bereiche von der Datenschicht sehen: Repository-Schnittstellen je Bereich (`dataapi.account`, `.catalog`, `.collection`, `.finances`, `.parts`, `.share`), Preisalarme (`.alarm`), Abgleich und Ausgang (`.stock`), Meldungen (`.message`, nur die Schnittstelle `MessageChannel`), Bauanleitungen (`.instructions`), Sprachwahl (`.language`), `AccountView`, `StockReconciliation`, `Baseline`, `MessageChannel`, `LoginStore`, Sitzungssignale und -ablage (`dataapi.session`: `SessionStore`, `Credentials`, `ServerLogout`, `SessionCleanup`, `GuestShares`, `GuestShareCleanup` …), Geräteablagen und Vertrauen zum Server (`dataapi.device`: `TrustRepository`, `LoginTrust`, `PasskeyOrigin`), `SetCreator`, `InstructionRepository`/`InstructionFiles` und ihre Typen, `AppLanguage` (nur die Wahl der Sprache); reines Kotlin ohne Android, ohne Retrofit, DataStore, Room und Hilt, und ohne Implementierung: Zustände und Signale (`MessageQueue`, `PasswordRequiredState`, `SecondFactorState`, `RightsState`, `ExpiredState`) liegen in `core-data` (`data.message`, `data.session`), reine Regeln (`AlarmInput`, `BrickLinkUrls`) in `core-model`; `config/detekt/modules/core-data-api.yml` verbietet veränderliche Flüsse und Sperren. Ausnahme: `pdfStore` und die Namenskonstanten der Bauanleitungen, die Benennungsregel, die Ablage und Betrachter teilen. Was einen `Context` braucht, liegt in `core-resources` (`LocalizedLanguage`) und `core-data` (`PartListsProvider.selection`). Die Bereiche und `core-state` hängen nur hieran (`ModuleEdges.depthCores` verbietet `feature-* → core-data`, `core-security`, `core-network` und `core-offline`, `ModuleEdges.cores` `core-state → core-data` im Hauptcode) |
| `core-data` | `ch.brickinventoryapp.data` | Basis der Datenschicht: Retrofit und OkHttp samt Clients (`data.client`, `data.di`; alle leiten aus einem Basis-Client ab, den `NetworkModule` als `@Singleton @BaseClient` hält), alle Retrofit-Schnittstellen (`data.api`; `core-data-sync` sendet über sie für jeden Bereich) und die Abbildungen, die mehr als ein Bereichsmodul braucht (`data.api.SharedMappings`), Token, Sitzung und Abmeldung (`data.token`, `data.session`, `data.redemption`), Bindung des Kontos an das Gerät (`data.account`: Anfrageschlüssel, Schrittschutz, Löschen der Kontodaten bei der Abmeldung — die Abmeldung setzt sie zurück, deshalb hier und nicht in `core-data-account`), Vorschau- und Antwortablagen (`data.cache`), Geräteablagen und Vertrauen (`data.device`), Dateien, Bauanleitungen und PDF (`data.file`, `data.util`, `data.service`), Ereignisströme (`data.stream`) und die Regeln, die jedes Repository teilt (`data.repository`: Abrufhelfer, `SendOutcome`; `Outcome` liegt in `core-model`). Kennt kein Bereichsmodul; was es den Bereichsmodulen zeigt, ist öffentlich, der Rest `internal`. Testhilfen (Test-API, Testserver, Ablagen) in `src/testFixtures`, Paket `data.testing` |
| `core-data-account` | `ch.brickinventoryapp.dataaccount` | Repositories des Kontos: Anmeldung, Geräte, Einstellungen (`AccountRepositoryImpl`), Haushalt (`HouseholdRepositoryImpl`), Verwaltung (`ManagementRepositoryImpl`) und die Sicht über gewählte Konten (`StoreAccountView`), gebunden in `dataaccount.di.AccountModule`; Fabriken ohne Hilt (`testAccountRepository` …) in testFixtures, Paket `dataaccount.testing` |
| `core-data-collection` | `ch.brickinventoryapp.datacollection` | Repositories der Sammlung: Sets und Papierkorb, Merkliste, Preisalarme, Set-Dateien, Katalog (`datacollection.catalog`) und Anlegen eines Sets über den Ereignisstrom (`datacollection.stream`), gebunden in `datacollection.di.CollectionModule`. Der Katalog liegt hier statt in einem eigenen Modul: zwei kleine Repositories über dieselbe `SetsApi` aus `core-data` |
| `core-data-parts` | `ch.brickinventoryapp.dataparts` | Repositories der Teile: lose Teile, Lagerorte und Minifiguren, gebunden in `dataparts.di.PartsModule` |
| `core-data-finances` | `ch.brickinventoryapp.datafinances` | Repositories der Finanzen: Werte, Preisverlauf und Gutscheine, gebunden in `datafinances.di.FinancesModule` |
| `core-data-sync` | `ch.brickinventoryapp.datasync` | Senden des Ausgangs: `Reconcile` (Reihenfolge, Halten, Schlüsselalter), `ServerSender`, `OutboxWorker` und `WorkManagerPlanner`, dazu `StoreStockReconciliation` (Meldungen an die Bildschirme), gebunden in `datasync.di.SyncModule`; pitest mutiert hier. Liegt über `core-data`, weil es mit dessen Retrofit-Schnittstellen sendet; `core-data` kennt es nicht, kein Bereich kennt es (`ModuleEdges.depthCores`) |
| `core-data-share` | `ch.brickinventoryapp.datashare` | Freigaben: die Gastansicht einer fremden Freigabe (Zugang in `ShareRepositoryImpl`, je Freigabe-Server ein eigener Client in `ShareClients`, abgeleitet aus dem Basis-Client von `core-data` (`@BaseClient`) mit eigenem Pool und Dispatcher für alle Freigaben, höchstens 16 gehalten; das Entfernen aller Zugänge beim Abmelden über `GuestShareCleanup`, gespeicherte Zugänge in `GuestShareStore`; was die Gastbildschirme lesen, setzt `SharedContentImpl` aus einem Leser je Teil der Besitzer-App zusammen: `SharedCollectionReader`, `SharedPiecesReader`, `SharedValuesReader`) und die Liste der eigenen Freigaben (`OwnSharesRepositoryImpl`), gebunden in `datashare.di.ShareModule`. Liegt über `core-data`, weil es dessen Retrofit-Schnittstellen (`ShareApi`, `OwnSharesApi`), TLS-Regeln und Abrufhelfer nutzt; `core-data` kennt es nicht, kein Bereich kennt es (`ModuleEdges.depthCores`) |
| `core-services` | `ch.brickinventoryapp.services` | CSV-Import und PDF-Export im Hintergrund sowie Preisalarm alle drei Stunden, alles über WorkManager (keine Vordergrunddienste); hängt an `core-data` |
| `core-auth` | `ch.brickinventoryapp.auth` | Nachweis am Gerät: App-Sperre (`AppLock`), Schrittschutz (`StepGuard`, `DevicesStepProtection`, `StepFlow`), Keystore-Schlüssel und Schlüsselbestätigung (`KeyBinding`), geheime Zwischenablage; ohne Compose, kennt nur `core-model` |
| `core-ui` | `ch.brickinventoryapp.ui` | Design-System: Theme und Bausteine ohne Fachwissen (Karten, Zeilen, Suchfeld, Dialoge, Kamera-Bausteine, Bildschirmschutz `PrivacyShield`); kennt `core-auth` nicht (`ModuleEdges.cores`) und hält keine Schlüssel (detekt `ForbiddenImport` in `config/detekt/modules/core-ui.yml`); kennt keine Ansichten und keine Servermodelle |
| `core-ui-auth` | `ch.brickinventoryapp.uiauth` | Die Bildschirme zu `core-auth`: Sperrbildschirm und Wahl der App-Sperre (`AppLockScreen`, `AppLockChoice`, `LocalAppLock`), das einmalige Angebot der strengen Sperre (`StrictModeOffer`), `StepLock` und die Rückfrage ohne Bildschirmsperre, Schutz der App-Übersicht, Warnung beim Kopieren von Geheimnissen; hängt an `core-model`, `core-resources`, `core-ui`, `core-auth` |
| `core-ui-inventory` | `ch.brickinventoryapp.uiinventory` | Fachliche Bausteine mehrerer Bereiche: Filterblatt, Haushalt- und Lagerortwahl, eigene Einträge, Preisdiagramm, Wertkacheln; dazu Kacheln, Zeilen und Abschnitte der Besitzeransichten (`gallery`, `parts`, `wanted`, `finances`, `setdetail`), die die Gastansicht einer Freigabe ebenso zeigt; die Liste „Wartende Änderungen“ samt Vergleich eines Konflikts (`outbox`, mit eigenen Anzeigetypen: die App übersetzt die aus `core-data-api`); hängt nur an `core-model`, `core-ui-state`, `core-resources`, `core-ui` |
| `core-state` | `ch.brickinventoryapp.state` | Sitzung (`state.session`: `AppUiState`, Kontowerte und der `SessionService`, der Anmeldung, Abmeldung und Einstellungen über die Bildschirme hinweg folgt), Blickfeld, Texte, Basis der Bereichs-ViewModels, AppViewModel, die Käufe eines Eintrags (`state.purchases`: `PurchasesViewModel`, `PurchasesActions`, `ManualItemDetailUiState`; `feature-collection` und `feature-parts` zeigen sie, ohne einander zu kennen) und die übrigen in `ModuleEdges.stateViewModels` begründeten ViewModels (`moduleEdgesCheck` vergleicht die Liste mit den Quellen); liest das Vertrauen zum Server über `TrustRepository` aus `core-data-api` (nicht aus `core-security`), ohne `core-ui` und ohne Compose (`ModuleEdges.withoutUi`). Sitzung und Käufe waren eigene Module; sie hatten dieselben Kanten wie der Zustand und keine Regel, die sie trennte |
| `core-navigation` | `ch.brickinventoryapp.navigation` | `AreaEnvironment`: was jeder Bereich von der App zum Zeigen seiner Ziele bekommt (NavController, Bilder, Snackbar, Sitzung, Blickfeld, Rollgedächtnis) — einzelne Flüsse und Rückrufe, kein AppViewModel. Ein eigenes Modul trotz einer Datei: Es braucht Compose und `core-state`; `core-state` ist ohne Compose (`ModuleEdges.withoutUi`), `core-ui` und `core-ui-inventory` kennen keinen Zustand — ein Zusammenlegen bräche eine dieser Regeln |
| `feature-login` | `ch.brickinventoryapp.login` | Anmelden, Server einrichten, QR; Pin-Regeln über `LoginTrust`, rpId-Prüfung über `PasskeyOrigin` (beide `core-data-api`), ohne `core-security` |
| `feature-catalog` | `ch.brickinventoryapp.catalog` | Katalog und Katalog-Detail |
| `feature-collection` | `ch.brickinventoryapp.collection` | Galerie, Set-Detail, Merkliste, Käufe, Vergleich, Scanner |
| `feature-parts` | `ch.brickinventoryapp.parts` | Teile, Minifiguren, eigene Einträge, Teilelisten |
| `feature-finances` | `ch.brickinventoryapp.finances` | Finanzen, Gutscheine, PDF-Betrachter |
| `feature-account` | `ch.brickinventoryapp.account` | Einstellungen, darunter die Verwaltung der eigenen Freigaben (`SharesViewModel`) |
| `feature-management` | `ch.brickinventoryapp.management` | Monitoring für Verwalter |
| `feature-share` | `ch.brickinventoryapp.share` | Freigaben: Ansicht für Gäste (nur online, nur lesen) aus den Bausteinen der Besitzeransichten; die Verwaltung für den Besitzer liegt in `feature-account` |
| `app` | `ch.brickinventoryapp.app` | Setzt die Navigation zusammen (jeder Bereich hält seine Routen, fremde Ziele öffnet er über Rückrufe, die nur `TargetEnvironment` erfüllt), Hilt-Einstieg, Activity, CSV-Import-Balken, Widget |
| `baselineprofile` | `ch.brickinventoryapp.baselineprofile` | Erzeugt das Baseline-Profil der App und misst Start und Galerie (Makrobenchmarks) auf einem verwalteten Gerät; kein Teil der ausgelieferten App |

### Die Datenschicht nach Bereichen

`core-data` ist die Basis; über ihr liegt je Bereich von `core-data-api` ein Modul mit dessen Repositories
(`core-data-account`, `-collection`, `-parts`, `-finances`), daneben `core-data-sync` (Ausgang) und
`core-data-share` (Freigaben). Kein Bereichsmodul kennt ein anderes, und die Basis kennt keines
(`ModuleEdges.cores`); was zwei Bereiche teilen, liegt in der Basis. Die App bindet die Bereichsmodule nur
für Hilt ein (`ModuleEdges.implementations`), die Bereiche sehen weiterhin nur `core-data-api`
(`ModuleEdges.depthCores`). Ein Test liegt im Modul des Repositorys, das er prüft; braucht er ein zweites,
baut er es über dessen testFixtures (`testSetsRepository` …), nicht über die Klasse.

### Kleinstmodule

Drei Module haben kaum Kotlin. Jedes trennt etwas, das kein grösseres Modul tragen kann:

| Modul | Zeilen | Warum ein eigenes Modul |
| --- | --- | --- |
| `core-resources` | 31 (dazu Texte in allen Sprachen, Schriften, Bilder) | Android-Ressourcen, die Oberfläche und Datenschicht teilen (Fehlertexte in Arbeitern und Mitteilungen). `core-model` ist reines Kotlin und hat keine Ressourcen (`ModuleEdges.jvmOnly`), `core-ui` bringt Compose, das unter dem Zustand verboten ist (`ModuleEdges.withoutUi`) |
| `core-navigation` | 43 | `AreaEnvironment` braucht Compose und `core-state`. `core-state` bleibt ohne Compose, `core-ui` und `core-ui-inventory` kennen keinen Zustand — ein Zusammenlegen bräche eine dieser Regeln |
| `core-log` | 48 | Die Logcat-Sperre hängt am `BuildConfig.DEBUG` eines Android-Moduls (also nicht `core-model`), und Tresor (`core-security`) wie Datenschicht protokollieren, ohne einander zu kennen: in einem der beiden läge es für das andere falsch |

Jedes Modul hat seinen eigenen Paketstamm: Paket = Stamm + bisheriger
Unterpfad (`ui.screens` in `feature-collection` heisst
`ch.brickinventoryapp.collection.ui.screens`); `core-ui` und `core-data` beginnen
schon mit ihrem Stamm (`ch.brickinventoryapp.ui.*`, `ch.brickinventoryapp.data.*`); die Bereichsmodule der
Datenschicht haben eigene Stämme (`core-data-parts` → `ch.brickinventoryapp.dataparts`).
Die Tests eines Moduls liegen direkt im Stamm. Aus einem Import ist so das Modul
ablesbar, und kein Paket verteilt sich auf zwei Module (`moduleEdgesCheck` prüft den Ordner, detekt `InvalidPackageDeclaration` das Paket jeder Datei). Die R-Klassen folgen dem `namespace` des Moduls
(ch.brickinventoryapp.core.ui.R für `core-ui`, `ch.brickinventoryapp.resources.R`), die der
App bleibt `ch.brickinventoryapp.R`. Was ein Modul dem anderen zeigt, ist
öffentlich, der Rest `internal`. Die Bibliothekskonventionen schalten dafür den Explicit-API-Modus ein
(`build-logic`, `explicitApi()`): Jede öffentliche Deklaration trägt `public` und einen
Rückgabetyp; Testhilfen in `src/testFixtures` sind ausgenommen.

Ein Test liegt im Modul des Codes, den er ausführt: Bildschirme und Bausteine eines Bereichs in dessen
`src/test`, samt Referenzbildern unter `src/test/screenshots` (Fotostudio, Beispielbilder und Bildanfragen
aus den testFixtures von `core-ui`, Beispielwelt aus denen von `core-state`). In `app/src/test` bleibt, was
die Verdrahtung der App braucht: Navigation über alle Bereiche, `TestApp`, Aktivität, Sperre, Widget und
Tests, die Bildschirme mehrerer Bereiche nebeneinander prüfen.

