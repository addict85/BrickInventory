# Module

*Deutsch · [English](MODULES.md)*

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
| `core-contract` | `ch.brickinventoryapp.contract` | Wire-Format: Anfragen und Antworten des Servers (API v2) in `ContractSets.kt` usw. (eine Datei je OpenAPI-Tag; Pflichtfelder einer Antwort ohne Vorgabe, Testbauer `test…()` in testFixtures), erzeugt aus `Web-App/docs/openapi-v2.json` (`npm run contract` im Ordner `Web-App`, nie von Hand; Namen, Fachtypen und Rümpfe in `Web-App/scripts/generate/contract-kotlin-mapping.js`), abgeleitete Werte in `Supplements.kt`, unter `contract.mapping` die Abbildung auf die Fachtypen in `core-model`; reines Kotlin, kennt `core-model`, nicht umgekehrt; eingebunden nur von der Datenschicht (`ModuleEdges.wireMarker`: `core-data-remote`, `core-data`, seine Bereichsmodule, `core-data-sync`, `core-data-share`) |
| `core-resources` | `ch.brickinventoryapp.resources` | Android-Grundlage unter allen Schichten, ohne Compose: Texte (alle Sprachen), Schriften, Bilder (`ch.brickinventoryapp.resources.R`), `errorCodeText` (welcher Text einen Fehlercode des Servers nennt), `LocalizedLanguage` und `AppLog` (`resources.log`), der einzige Schreiber nach Logcat, nur im Debug-Build (Sperre am `BuildConfig.DEBUG` dieses Moduls); was Hilt baut, bekommt die Schnittstelle `Logger`, ein Test liest über einen eigenen `GatedLogger`; kennt nur `core-model` |
| `core-network` | `ch.brickinventoryapp.network` | Wächter-Interceptor (`ServerGuard`), Netzrichtlinie, Adress- und Bild-Host-Prüfung (für Bereiche, Sitzung und Zustand als `NetworkAddressRules` hinter `AddressRules` aus `core-model`; nur die Datenschicht und die App kennen `core-network`), Anfragebeweis mit dem Anfrageschlüssel über `RequestSigner` aus `core-model`; kennt weder Room noch Hilt noch `core-security` |
| `core-security` | `ch.brickinventoryapp.security` | Token-Tresor im Keystore, Ablageschlüssel und verschlüsselte Ablagen, TLS-Vertrauen zum eigenen Server (Pins), Passkey-Regeln, der Anfrageschlüssel hinter `RequestSigner` (`core-model`); kennt weder Room noch Repositories noch `core-network` (`ModuleEdges.cores`) |
| `core-offline` | `ch.brickinventoryapp.offline` | Room samt Schema (`core-offline/schemas`, SQLCipher), Offlineablage, Ausgang und lokale Anwendung von Bearbeitungen, alles in Fachtypen; kennt weder Netz noch Repositories noch das Wire-Format |
| `core-data-api` | `ch.brickinventoryapp.dataapi` | Was die Bereiche von der Datenschicht sehen: Repository-Schnittstellen je Bereich (`dataapi.account`, `.catalog`, `.collection`, `.finances`, `.parts`, `.share`), Preisalarme (`.alarm`), Abgleich und Ausgang (`.stock`), Meldungen (`.message`, nur die Schnittstelle `MessageChannel`), Bauanleitungen (`.instructions`), Sprachwahl (`.language`), `AccountView`, `StockReconciliation`, `Baseline`, `MessageChannel`, `LoginStore`, Sitzungssignale und -ablage (`dataapi.session`: `SessionStore`, `Credentials`, `ServerLogout`, `SessionCleanup`, `GuestShares`, `GuestShareCleanup` …), Geräteablagen und Vertrauen zum Server (`dataapi.device`: `TrustRepository`, `LoginTrust`, `PasskeyOrigin`), `SetCreator`, `InstructionRepository`/`InstructionFiles` und ihre Typen, `AppLanguage` (nur die Wahl der Sprache); reines Kotlin ohne Android, ohne Retrofit, DataStore, Room und Hilt, und ohne Implementierung: Zustände und Signale (`MessageQueue`, `PasswordRequiredState`, `SecondFactorState`, `RightsState`, `ExpiredState`) liegen in `core-data` (`data.message`, `data.session`), reine Regeln (`AlarmInput`, `BrickLinkUrls`) in `core-model`; `config/detekt/modules/core-data-api.yml` verbietet veränderliche Flüsse und Sperren. Ausnahme: `pdfStore` und die Namenskonstanten der Bauanleitungen, die Benennungsregel, die Ablage und Betrachter teilen. Was einen `Context` braucht, liegt in `core-resources` (`LocalizedLanguage`) und `core-data` (`PartListsProvider.selection`). Die Bereiche und `core-state` hängen nur hieran (`ModuleEdges.depthCores` verbietet `feature-* → core-data`, `core-security`, `core-network` und `core-offline`, `ModuleEdges.cores` `core-state → core-data` im Hauptcode) |
| `core-data-remote` | `ch.brickinventoryapp.dataremote` | Transport der Datenschicht: Retrofit und OkHttp samt Clients (`dataremote.client`, `dataremote.di`; alle leiten aus einem Basis-Client ab, den `RemoteNetworkModule` als `@Singleton @BaseClient` hält), `safeCall` (macht aus einer Retrofit-Antwort ein Ergebnis), alle Retrofit-Schnittstellen (`dataremote.api`, erzeugt von `npm run contract`; `core-data-sync` sendet über sie für jeden Bereich) und die Abbildungen, die mehr als ein Bereichsmodul braucht (`dataremote.api.SharedMappings`), Token, Tausch und Abmeldeaufträge (`dataremote.token`, `dataremote.redemption`), Bindung des Kontos an das Gerät (`dataremote.account`: Anfrageschlüssel, Schrittschutz, Löschen der Kontodaten), Geräteablagen und Vertrauen (`dataremote.device`). Kennt keine Regel eines Repositorys und keine Sitzung; was es `core-data` und den Bereichsmodulen zeigt, ist öffentlich, der Rest `internal`. Testhilfen (Test-API, Testserver, `TestStore`, `TestDevice`, Token-Ablagen) in `src/testFixtures`, Paket `dataremote.testing` |
| `core-data` | `ch.brickinventoryapp.data` | Basis der Repositories auf dem Transport: die Regeln, die jedes Repository teilt (`data.repository`: Abrufhelfer, `SendOutcome`; `Outcome` liegt in `core-model`), Sitzung, Signale und Aufräumen bei der Abmeldung (`data.session`), Vorschau- und Antwortablagen samt Bild-Client (`data.cache`, `data.di.NetworkModule`), Dateien, Bauanleitungen und PDF (`data.file`, `data.util`, `data.service`), Ereignisströme samt ihrem Client (`data.stream`, `@SseClient`) und Meldungen (`data.message`). Kennt kein Bereichsmodul; was es den Bereichsmodulen zeigt, ist öffentlich, der Rest `internal`. Seine testFixtures (Paket `data.testing`) geben die von `core-data-remote` weiter |
| `core-data-collection` | `ch.brickinventoryapp.datacollection` | Repositories der Bereiche. Bestand: Sets und Papierkorb, Merkliste, Preisalarme, Set-Dateien, Katalog (`datacollection.catalog`), Anlegen eines Sets über den Ereignisstrom (`datacollection.stream`), Finanzen: Werte, Preisverlauf und Gutscheine (`datacollection.finances`), dazu lose Teile, Lagerorte und Minifiguren (`datacollection.parts`), gebunden in `datacollection.di.CollectionModule`, `datacollection.di.FinancesModule` und `datacollection.parts.di.PartsModule`. Konto (`datacollection.account`): Anmeldung, Geräte, Einstellungen (`AccountRepositoryImpl`), Haushalt (`HouseholdRepositoryImpl`), Verwaltung (`ManagementRepositoryImpl`) und die Sicht über gewählte Konten (`StoreAccountView`), gebunden in `datacollection.account.di.AccountModule`. Fabriken ohne Hilt (`testSetsRepository`, `testAccountRepository` …) in testFixtures, Pakete `datacollection.testing`, `datacollection.parts.testing`, `datacollection.account.testing` |
| `core-data-sync` | `ch.brickinventoryapp.datasync` | Die Hintergrundarbeit der Datenschicht. `datasync` sendet den Ausgang: `Reconcile` (Reihenfolge, Halten, Schlüsselalter), `ServerSender`, `OutboxWorker` und `WorkManagerPlanner`, dazu `StoreStockReconciliation` (Meldungen an die Bildschirme), gebunden in `datasync.di.SyncModule`; pitest mutiert hier (ohne `datasync.services`). `datasync.services` hält die übrigen Android-Komponenten ausserhalb eines Bildschirms: CSV-Import und PDF-Export im Hintergrund sowie Preisalarm alle drei Stunden, alles über WorkManager (keine Vordergrunddienste), und der `PartListsProvider`, der die Teileliste an die gewählte App gibt (die Abmeldung in `core-data` entzieht seine Leserechte über `PartListGrants`). Liegt über `core-data`, weil es mit dessen Abgleichsregeln und den Retrofit-Schnittstellen aus `core-data-remote` arbeitet; `core-data` kennt es nicht, kein Bereich kennt es (`ModuleEdges.depthCores`) |
| `core-data-share` | `ch.brickinventoryapp.datashare` | Freigaben: die Gastansicht einer fremden Freigabe (Zugang in `ShareRepositoryImpl`, je Freigabe-Server ein eigener Client in `ShareClients`, abgeleitet aus dem Basis-Client von `core-data-remote` (`@BaseClient`) mit eigenem Pool und Dispatcher für alle Freigaben, höchstens 16 gehalten; das Entfernen aller Zugänge beim Abmelden über `GuestShareCleanup` aus `core-data-api`, gespeicherte Zugänge in `GuestShareStore`; was die Gastbildschirme lesen, setzt `SharedContentImpl` aus einem Leser je Teil der Besitzer-App zusammen: `SharedCollectionReader`, `SharedPiecesReader`, `SharedValuesReader`) und die Liste der eigenen Freigaben (`OwnSharesRepositoryImpl`), gebunden in `datashare.di.ShareModule`. Liegt über `core-data`, weil es die Retrofit-Schnittstellen (`ShareApi`, `OwnSharesApi`) und TLS-Regeln aus `core-data-remote` und die Abrufhelfer aus `core-data` nutzt; `core-data` kennt es nicht, kein Bereich kennt es (`ModuleEdges.depthCores`) |
| `core-auth` | `ch.brickinventoryapp.auth` | Nachweis am Gerät: App-Sperre (`AppLock`), Schrittschutz (`StepGuard`, `DevicesStepProtection`, `StepFlow`), Keystore-Schlüssel und Schlüsselbestätigung (`KeyBinding`), geheime Zwischenablage; ohne Compose, kennt nur `core-model` |
| `core-ui` | `ch.brickinventoryapp.ui` | Design-System: Theme und Bausteine ohne Fachwissen (Karten, Zeilen, Suchfeld, Dialoge, Kamera-Bausteine, Bildschirmschutz `PrivacyShield`); hängt nur an `core-model`, `core-ui-state`, `core-resources`; kennt `core-auth` nicht (`ModuleEdges.cores`) und hält keine Schlüssel (detekt `ForbiddenImport` in `config/detekt/modules/core-ui.yml`); kennt weder Daten noch Zustand noch Servermodelle |
| `core-ui-inventory` | `ch.brickinventoryapp.uiinventory` | Die fachlichen Bausteine mehrerer Bereiche, gezeichnet mit dem Design-System: Filterblatt, Haushalt- und Lagerortwahl, eigene Einträge, Preisdiagramm, Wertkacheln, Kacheln, Zeilen und Abschnitte der Besitzeransichten (`gallery`, `parts`, `wanted`, `finances`, `setdetail`), die die Gastansicht einer Freigabe ebenso zeigt, und die Liste „Wartende Änderungen“ samt Vergleich eines Konflikts (`outbox`, mit eigenen Anzeigetypen: die App übersetzt die aus `core-data-api`); hängt an `core-model`, `core-ui-state`, `core-resources`, `core-ui`; dieselbe Importgrenze wie `core-ui` (`config/detekt/modules/core-ui-inventory.yml`); Fotos der Bausteine unter `src/test/screenshots` |
| `core-state` | `ch.brickinventoryapp.state` | Sitzung (`state.session`: `AppUiState`, Kontowerte und der `SessionService`, der Anmeldung, Abmeldung und Einstellungen über die Bildschirme hinweg folgt), Blickfeld, Texte, Basis der Bereichs-ViewModels, AppViewModel, die Käufe eines Eintrags (`state.purchases`: `PurchasesViewModel`, `PurchasesActions`, `ManualItemDetailUiState`; Sets und Teile in `feature-collection` zeigen sie, und `ModuleEdges.stateViewModels` sagt, was sie noch hier hält) und die übrigen in `ModuleEdges.stateViewModels` begründeten ViewModels (`moduleEdgesCheck` vergleicht die Liste mit den Quellen); liest das Vertrauen zum Server über `TrustRepository` aus `core-data-api` (nicht aus `core-security`), ohne `core-ui` und ohne Compose (`ModuleEdges.withoutUi`). Sitzung und Käufe waren eigene Module; sie hatten dieselben Kanten wie der Zustand und keine Regel, die sie trennte |
| `core-ui-shell` | `ch.brickinventoryapp.uishell` | Was jeder Bereich vom Rahmen der App bekommt, in Compose über dem Zustand: `AreaEnvironment` (NavController, Bilder, Snackbar, Sitzung, Blickfeld, Rollgedächtnis — einzelne Flüsse und Rückrufe, kein AppViewModel; `uishell.navigation`) und die Bildschirme zu `core-auth` (`uishell.auth`): Sperrbildschirm und Wahl der App-Sperre (`AppLockScreen`, `AppLockChoice`, `LocalAppLock`), das einmalige Angebot der strengen Sperre (`StrictModeOffer`), `StepLock` und die Rückfrage ohne Bildschirmsperre, Schutz der App-Übersicht, Warnung beim Kopieren von Geheimnissen; hängt an `core-model`, `core-ui-state`, `core-resources`, `core-ui`, `core-auth`, `core-state` |
| `feature-login` | `ch.brickinventoryapp.login` | Anmelden, Server einrichten, QR; Pin-Regeln über `LoginTrust`, rpId-Prüfung über `PasskeyOrigin` (beide `core-data-api`), ohne `core-security` |
| `feature-collection` | `ch.brickinventoryapp.collection` | Die eigenen Sets: Galerie, Set-Detail, Merkliste, Käufe, Vergleich, Scanner |
| `feature-catalog` | `ch.brickinventoryapp.catalog` | Katalog und Katalog-Detail; Set, Merkliste und Scanner der Galerie öffnet es über Rückrufe der App |
| `feature-parts` | `ch.brickinventoryapp.parts` | Teile, Minifiguren, eigene Einträge, Teilelisten; Set, Käufe und Scanner der Galerie öffnet es über Rückrufe der App |
| `feature-finances` | `ch.brickinventoryapp.finances` | Finanzen, Gutscheine, PDF-Betrachter |
| `feature-account` | `ch.brickinventoryapp.account` | Einstellungen, darunter die Verwaltung der eigenen Freigaben (`SharesViewModel`) |
| `feature-management` | `ch.brickinventoryapp.management` | Monitoring für Verwalter: Cache, Kontingente, Protokoll, Hintergrundarbeit; Geräteschalter und Schrittsperre teilt es mit den Einstellungen über `core-state` und `core-ui-shell` |
| `feature-share` | `ch.brickinventoryapp.share` | Freigaben: Ansicht für Gäste (nur online, nur lesen) aus den Bausteinen der Besitzeransichten; die Verwaltung für den Besitzer liegt in `feature-account` |
| `app` | `ch.brickinventoryapp.app` | Setzt die Navigation zusammen (jeder Bereich hält seine Routen, fremde Ziele öffnet er über Rückrufe, die nur `TargetEnvironment` erfüllt), Hilt-Einstieg, Activity, CSV-Import-Balken, Widget |
| `baselineprofile` | `ch.brickinventoryapp.baselineprofile` | Erzeugt das Baseline-Profil der App und misst Start und Galerie (Makrobenchmarks) auf einem verwalteten Gerät; kein Teil der ausgelieferten App |

### Die Datenschicht nach Bereichen

`core-data-remote` ist der Transport (Clients, Retrofit, Token, Geräteablagen), `core-data` die Basis darüber
(Regeln der Repositories, Sitzung, Ablagen); über ihr liegen die Repositories der Bereiche von `core-data-api` in einem Modul
(`core-data-collection`: Bestand samt Katalog, Finanzen und Teilen, dazu das Konto), daneben `core-data-sync` (Ausgang und übrige Hintergrundarbeit) und
`core-data-share` (Freigaben). Keines dieser Module kennt ein anderes, und die Basis kennt keines
(`ModuleEdges.cores`); was zwei Bereiche teilen, liegt in der Basis, und der Transport kennt die Basis nicht. Die App bindet die Bereichsmodule nur
für Hilt ein (`ModuleEdges.implementations`), die Bereiche sehen weiterhin nur `core-data-api`
(`ModuleEdges.depthCores`). Ein Test liegt im Modul des Repositorys, das er prüft; braucht er ein zweites,
baut er es über dessen testFixtures (`testSetsRepository` …), nicht über die Klasse.

### Warum jedes Modul eigenständig ist

Ein Modul kostet ein Build-Skript, eine Sperrdatei (`gradle.lockfile`), eine Abdeckungsgrenze
(`build-logic/convention/src/main/kotlin/ch/brickinventoryapp/buildlogic/Coverage.kt`) und eine Zeile in
`ModuleEdges.cores`. Es bleibt nur, wo es eine Regel trägt, die ein Nachbar nicht tragen kann. Die Repositories von Konto, Katalog,
Finanzen und Teilen hatten keine solche Regel und liegen deshalb in `core-data-collection`.

| Modul | Warum ein eigenes Modul |
| --- | --- |
| `core-model` | Die gemeinsame Sprache aller Schichten bleibt reines Kotlin (`ModuleEdges.jvmOnly`), damit ihre Regeln ohne Android und Robolectric prüfbar sind. |
| `core-ui-state` | Zustand der Oberfläche, den die Datenschicht nie sehen darf; in `core-model` sähe ihn jedes Repository, in `core-ui` hinge er an Compose. |
| `core-contract` | Das erzeugte Wire-Format kennt nur die Datenschicht (`ModuleEdges.wireMarker`); läge es in `core-model`, sähen Bereiche und Zustand Server-DTOs. |
| `core-resources` | Was `core-model` als reines Kotlin nicht tragen kann (`ModuleEdges.jvmOnly`) und unter dem Zustand ohne Compose bleiben muss (`ModuleEdges.withoutUi`): Android-Ressourcen und die Logcat-Sperre am `BuildConfig.DEBUG`. Beides lesen Arbeiter, Tresor und Datenschicht; früher zwei Module mit zusammen rund 80 Zeilen Kotlin. |
| `core-network` | Netzrichtlinie und Wächter liegen neben dem Tresor, ohne ihn zu kennen (`ModuleEdges.cores`), und sind ein eigenes pitest-Ziel. |
| `core-security` | Tresor, Pins und Schlüssel sind das Ziel mit der strengsten Mutationsschwelle; nur `app/di` bindet es ein. |
| `core-offline` | Room und SQLCipher samt Schema-Historie; weder Netz noch Wire-Format dürfen hineinreichen, und pitest mutiert hier. |
| `core-data-api` | Die einzige Sicht der Bereiche auf die Datenschicht, reines Kotlin ohne Implementierung (`ModuleEdges.depthCores`). |
| `core-data-remote` | Clients, Retrofit-Schnittstellen und Token kennen keine Regel eines Repositorys: eine Änderung an Abrufhelfern, Sitzung oder Ablagen baut den Transport nicht neu, und der Generator der Schnittstellen schreibt in ein Modul ohne Handcode der Repositories; pitest mutiert `safeCall`. |
| `core-data` | Basis aller Repositories (Regeln, Sitzung, Ablagen) über dem Transport; was zwei Bereiche teilen, liegt hier, und pitest mutiert `data.repository` und `data.session`. |
| `core-data-collection` | Die Repositories der Bereiche über der Basis: nur die App bindet sie (`ModuleEdges.implementations`), kein Bereich sieht sie (`ModuleEdges.depthCores`), und alle lesen dieselben Schnittstellen aus `core-data-remote`. Bestand und Konto waren zwei Module mit denselben Kanten bis auf `core-resources`; die Tests des Kontos schrieben schon Sets in dieselbe Ablage. |
| `core-data-sync` | Hintergrundarbeit mit eigenem Einstieg (Ausgang, WorkManager-Arbeiten, der ContentProvider der Teileliste): sie sendet und liest für jeden Bereich und liegt deshalb über allen, kein Bereich startet sie direkt, und die Basis bleibt frei von Komponenten des Manifests; pitest mutiert den Ausgang. Früher zwei Module mit denselben Kanten bis auf `core-resources`, beide über WorkManager und Hilt-Arbeiter, beide nur von der App eingebunden. |
| `core-data-share` | Gastzugänge mit je einem Client pro fremdem Server; sie brauchen `core-security`, das `core-data-collection` nicht kennt; deshalb nicht mit ihm vereint. |
| `core-auth` | Nachweis am Gerät ohne Compose (`ModuleEdges.withoutUi`), damit Zustand und Arbeiter ihn nutzen; eigenes pitest-Ziel. |
| `core-ui` | Design-System ohne Fachwissen: nur Darstellung, ohne Daten, Zustand und Schlüssel (`ModuleEdges.cores`, `config/detekt/modules/core-ui.yml`); fast jede Änderung an einem Bildschirm baut nur es neu, nicht die Bereiche darüber. |
| `core-ui-inventory` | Die fachlichen Bausteine, die mehrere Bereiche und die Gastansicht zeigen, mit denselben Grenzen wie `core-ui`, aber über ihm: Mit ihnen war `core-ui` über 6000 Zeilen, und eine Änderung an einer Kachel baute das Design-System neu. Früher ein eigenes Modul, dann mit `core-ui` vereint, weil fast jeder Bereich beide einband; die Grösse trennt sie wieder. |
| `core-state` | Sitzung und geteilte ViewModels ohne Compose (`ModuleEdges.withoutUi`, `ModuleEdges.stateViewModels`). |
| `core-ui-shell` | Compose über Zustand und Gerätenachweis, das jeder Bereich einbindet: `core-state` und `core-auth` bleiben ohne Compose (`ModuleEdges.withoutUi`), `core-ui` kennt weder `core-auth` noch den Zustand und hält keine Schlüssel. Früher zwei Module (`AreaEnvironment` allein, rund 40 Zeilen, und die Sperrbildschirme, rund 220), die dieselben Bereiche aus demselben Grund einbanden. |
| `feature-*` | Ein Bereich je Modul; keiner kennt einen anderen (`ModuleEdges.violations`), und eine Änderung baut nur ihn neu. Galerie (`feature-collection`), Katalog (`feature-catalog`) und Teile (`feature-parts`) sind drei Bereiche: zusammen lagen sie über 6000 Zeilen, und keine Klasse des einen Pakets nannte eine des anderen; Katalog und Teile öffnen die Ziele der Galerie wie jeder Bereich über Rückrufe der App, die Käufe teilen Galerie und Teile über `core-state`, ihre Daten liegen gemeinsam in `core-data-collection`. Das Monitoring ist ein eigener Bereich (`feature-management`): mit ihm lag `feature-account` über 6000 Zeilen, und was es mit den Einstellungen teilt, die Geräteschalter (`DevicesSettingsViewModel`) und die Schrittsperre, liegt schon in `core-state` und `core-ui-shell`. Login, Finanzen (eigene Sperre für Gutscheine, PDF-Betrachter) und die Gastansicht bleiben eigene Bereiche. |
| `app` | Setzt die Bereiche zusammen und hält den Hilt-Graphen; nur hier treffen Implementierungen und Bereiche aufeinander. |
| `baselineprofile` | Makrobenchmarks und Baseline-Profil; läuft nur auf einem Gerät und wird nicht ausgeliefert. |

Paket = Modul: Jedes Modul hat genau einen Paketstamm, den Modulnamen ohne `core-`/`feature-` und ohne
Bindestriche (`ModuleEdges.packageStem`: `core-data-remote` → `ch.brickinventoryapp.dataremote`, `core-ui-shell` →
`ch.brickinventoryapp.uishell`, `feature-collection` → `ch.brickinventoryapp.collection`); jede Datei, Tests und
testFixtures eingeschlossen, liegt in diesem Stamm oder darunter. Was ein Modul bei einer Zusammenlegung aufnahm,
wird ein Unterpaket (`resources.log`, `uishell.auth`, `uishell.navigation`, `datacollection.parts`,
`datacollection.account`, `datasync.services`): ein eigenes Modul wäre dort mehr Bau als Grenze, etwa für `AppLog`
mit rund 40 Zeilen. Wo ein Paket eine eigene Domäne trägt und sein Modul sonst zu gross wäre, wird es ein Modul
(`core-ui-inventory`, `feature-parts`, `feature-catalog`, `feature-management`).
Aus einem Import ist so das Modul ablesbar, und kein Paket verteilt sich auf zwei Module: `moduleEdgesCheck` prüft die
Ordner unter `ch/brickinventoryapp`, die detekt-Regel `PackageFollowsModule` das Paket jeder Datei, `InvalidPackageDeclaration`
Paket gegen Ordner. Ein Klassenname, den WorkManager speichert, bleibt über eine Umbenennung hinweg auflösbar
(`RenamedWorkerFactory` in `core-data-sync`).

Kein Modul hält mehr als 6000 Zeilen Produktivcode (`ModuleEdges.MAX_PRODUCTION_LINES`, geprüft von `moduleEdgesCheck`):
gezählt werden die Zeilen in `src/main`, die Code tragen, ohne Leer- und Kommentarzeilen (`ModuleEdges.codeLines`);
erzeugter Code ist ausgenommen (`ModuleEdges.generatedSources`: `core-contract`). Wächst ein Modul darüber, wird es
entlang eines Pakets mit eigener Domäne geteilt, nicht entlang einer beliebigen Grenze. Die R-Klassen folgen dem `namespace` des Moduls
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

