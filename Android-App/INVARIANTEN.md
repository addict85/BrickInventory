# Invarianten — bitte vor Änderungen lesen

*Deutsch · [English](INVARIANTS.md)*

Regeln, die in diesem Projekt schon gebrochen wurden: je eine Regel, die Dateien, an denen
sie hängt, und der Test, der sie hält. Die Geschichte einer Regel steht in den Commits
(`git log -S '<Stichwort>' -- Android-App/INVARIANTEN.md`; die lange Fassung zuletzt in 94184d8).
Ob der Test die Regel noch ganz trägt, prüft er nicht; dass jede genannte Datei und jeder genannte
Test existiert, prüft `docPathsCheck` (läuft mit `moduleEdgesCheck`). Schlägt ein Test fehl, ist die Regel
verletzt — den Code korrigieren, nicht den Test.

## Kamera

**Autofokus.** `CONTROL_AF_MODE_CONTINUOUS_PICTURE` steht an Preview **und** ImageAnalysis
(CameraX legt beide zu einem Request zusammen; steht er nur an einem, entscheidet das
Gerät). Kein getaktetes `startFocusAndMetering`; Tap-to-Focus nur im Touch-Listener.
Genau **ein** Touch-Listener (`setOnTouchListener` ersetzt), in der `factory`, mit
`disableAutoCancel()`. Änderungen daran nur mit Gerätetest.
Dateien: `collection/ui/screens/BarcodeScannerScreen.kt`, `BarcodeAnalyzer.kt`,
`login/ui/screens/SetupQr.kt` · Prüfung: detekt `brickinventory: CameraFocus`

**CameraX 1.6.** `future.get()` und das ganze Binden stehen im `try` des Listeners (ab 1.4
wirft CameraX bei belegter Kamera). Die Analyse bleibt `OUTPUT_IMAGE_FORMAT_YUV_420_888`; RGBA lädt eine
unausgerichtete native Bibliothek nach. Preview und Analyse binden als eine Session, die den Fokusmodus trägt.
Datei: `ui/screens/CameraSetup.kt` · Prüfung: detekt `brickinventory: CameraBinding`

**Aufräumen.** Was in `remember { }` entsteht und freigegeben werden muss (Executor,
ML-Kit-Client), braucht `DisposableEffect { onDispose { … } }`, das genau diesen Wert schliesst.
Prüfung: detekt `brickinventory: RememberedResource`

## Barcode und Erfassung

**Doppelklick-Sperre.** `confirmAddBarcode()` prüft `add` (ein `Operation`) zuerst und setzt es synchron
**vor** `viewModelScope.launch`; jeder Ausgang und `cancelBarcode()` setzt es zurück. Der
gesperrte Knopf ist nur Rückmeldung, kein Schutz.
Dateien: `collection/ui/viewmodel/EntryViewModel.kt`, `collection/ui/EntryStates.kt`,
`collection/ui/dialogs/BarcodeResultDialog.kt` · Test: `EntryViewModelTest`

**Ein Barcode-Pfad.** Scanner → `vm.resolveBarcode()` → `SetCatalogRepository.resolveBarcode()`; keine
Zweitimplementierung. Test: `SessionAndLifecycleTest`

**Eigener Fluss.** Scanner- und Dialogfelder liegen in `BarcodeUiState`, nicht in
`AppUiState` (sonst rekomponiert jeder Zwischenstand alle Reiter); Abmelden leert ihn.

**Erfolgloser Scan.** Die vier Wege ohne Setnummer setzen
`BarcodeUiState.requestManualEntry`; wer den Scanner einbindet, öffnet seine Erfassung
und quittiert. Test: `ManualEntryAfterScanTest`

**Zwei Preisfelder.** Sets schicken `purchase_price`, Teile und Figuren `unit_price`; der
Rumpf entsteht nur über `changeForSet()` bzw. `changeForPiece()`.
Datei: `contract/Supplements.kt` · Test: `PurchasesViewModelTest`

## Sitzung und Netz

**HTTP 401.** `safeCall()` meldet ihn als `Outcome.Failure.Rejected`; ein `refresh…()` gibt ihn
weiter und schreibt nichts in die Ablage, geleert wird sie beim Abmelden; der Interceptor meldet nur, wenn ein Token mitging
und es der eigene Server war.
Dateien: `data/repository/Fetch.kt`, `network/di/ServerGuard.kt`, `dataapi/session/SessionExpiredSignal.kt`,
`session/SessionService.kt` · Test: `SessionAndLifecycleTest`

**Token nur an die eigene Herkunft** (Schema, Host, Port, Basispfad). Was eine Antwort
auslöst, gilt nur der Sitzung, in der die Anfrage hinausging (Generation der
`TokenLimit`); Umleitungen bleiben in der Herkunft. Abmelden entwertet am Server oder
über `RedemptionWorker`; ein gesperrter Keystore heisst „später“, nie „abgemeldet“.
Dateien: `network/di/ServerGuard.kt`, `dataremote/redemption/Redemption.kt`, `security/VaultFinding.kt` ·
Tests: `ServerSwitchTest`, `TokenSwapTest`, `RedirectTest`, `BasePathTest`,
`RedemptionTest`, `VaultLockTest`

**Jede Anfrage mit Token trägt den Beweis.** Der Wächter signiert jede Anfrage, die das Token trägt, je Sprung
neu (Umleitung, Rotation, Nachsenden) über die Bytes, die wirklich hinausgehen (`RequestProof.buffered`), und den
Pfad unterhalb des Basispfads. Der Anfrageschlüssel ist ein eigener (`KeystoreRequestKey`: TEE, ohne
Nutzerauthentisierung, damit Ausgang und Widget gesperrt signieren), entsteht nach jeder Anmeldung mit der Nonce
des Servers und geht als Kette mit `purpose: "request"` hinaus; Abmelden löscht ihn. Solange der Server die
Adresse, die die App nutzt, als seine Herkunft nennt (/auth/me), signiert der Beweis auch sie (Version 3,
`ProofOrigin`). Ein abgelehnter Beweis (`request_proof_*`) wird genau einmal neu signiert und ohne die Herkunft
wiederholt, mit der Uhr aus der Kopfzeile `Date`.
Dateien: `network/di/ServerGuard.kt`, `network/util/RequestProof.kt`, `security/RequestKey.kt`,
`dataremote/account/RequestBindingImpl.kt` · Tests: `RequestSigningTest`, `RequestKeyBindingTest`,
`LogoutCleansEverythingTest`

**Schrittschutz nur mit Attestation.** Der Geräteschlüssel entsteht mit der Nonce des
Servers und geht nur als Kette hinaus; jede Absage (auch 404) hält an, es gibt keinen
blossen Schlüssel und keinen Rückfall auf die Prüfung im Gerät. Gutscheine ohne
Geräteschlüssel lässt der Server bis zur Route durch, die dann einen Step-up-Beweis verlangt
(`StepAction.lockWithoutKey`, `StepUpGate` in `VoucherSteps`). Erzeugt zuerst im
StrongBox, nur ohne Chip im TEE (`strongBoxFirst`).
Dateien: `auth/KeyBinding.kt`, `dataremote/account/StepBindingImpl.kt`,
`auth/StrongBoxFirst.kt` · Tests: `KeyBindingTest`, `StepBindingTest`,
`StrongBoxFirstTest`

**Ein OkHttp-Stack.** Ausserhalb von core-data-remote und core-data-share kein eigener `OkHttpClient.Builder()`: Er
liefe am Wächter vorbei (Token, Klartext-Verbot, 401). Abweichende Zeiten über `newBuilder()`
des injizierten Clients (so die Bild- und Strom-Clients in core-data). core-data-remote baut drei Grundlagen: Server
(mit Wächter), Entwertung (ohne Wächter, mit dem Token des Auftrags) und der Nachweis des Servers (ohne Wächter, nennt
das Token nur als Hash, sechs Sekunden); core-data-share die vierte, Gast-Freigabe
(ohne Wächter und ohne Token, eigener Pin je Host, mit den TLS-Regeln von core-data-remote).
Dateien: `finances/ui/pdf/InstructionLoader.kt`, `dataremote/client/ServerClient.kt`, `dataremote/client/ServerProofClient.kt`, `datashare/ShareClients.kt` · Test: `InstructionDownloadTest`

**Outcome hat zwei Varianten.** Kein `else` in einem `when` über `Outcome`: Eine neue
Variante soll den Bau dort brechen, wo sie behandelt werden muss.
Datei: `model/outcome/Outcome.kt` · Prüfung: detekt `brickinventory: OutcomeWhenElse`

**Fehlermeldungen an einer Stelle.** Die Datenschicht meldet die Art des Fehlers, keinen
Satz; den Satz bildet `AppTexts.message()`, die Meldung des Servers hat Vorrang.
`technical` gehört ins Log, nie in die Anzeige. Ein Bildschirmzustand trägt `Load<T>` für Abrufe,
`Operation` für Handlungen (läuft, fertig, gescheitert mit `Message`), keinen fertigen Satz und
kein `running: Boolean`; alte Formen sind Review-Sache.
Tests: `AppTextsTest`, `LoadTest`, `OperationTest`

**Jede Fehlerart hat Text und Ausweg.** `errorTextId()` und `errorAction()` (`state/ui/ErrorTexts.kt`) bilden
jede Art von `Outcome.Failure` ohne `else` ab: Wiederholen, Anmelden (`Rejected`) oder Einstellungen
(`Plaintext`); `loadError()` gibt den Ausweg im `Load.Failure` mit.
Test: `FailureActionsTest`

**Eine Json-Konfiguration.** Server, Ablage und Cache lesen und schreiben mit `BrickJson`
(per DI als `Json`); keine zweite `Json { }`, und `BrickJson` nennt nur das DI-Modul.
Datei: `model/json/BrickJson.kt` · Test: `BrickJsonTest` · Prüfung: detekt `brickinventory: OneJson`

## Offline-Ablage

**Der Ausgang liegt in eigener Form.** Ein wartender Posten wird als `InitialForm`
(Fassung 1) abgelegt, nie als Server-Anfrage; eine unverträgliche Änderung bekommt eine
neue Fassung daneben. Lesen schreibt nie; ein unlesbarer Posten wird über
`cleanUnreadable()` als verworfen gemeldet, nie still gelöscht.
Dateien: `offline/InitialForm.kt`, `offline/room/RoomStores.kt`, `datasync/Reconcile.kt` ·
Tests: `InitialFormTest`, `InventoryDatabaseTest`, `OutboxNotifierTest`

**Eine Ablage.** Was offline gelten soll, liegt als Fach (`StockKind`) in der Room-Ablage,
auch eine einzelne Antwort ohne Liste (`refreshSingle()`); kein zweiter Plattenspeicher
daneben. Den früheren (`noBackupFilesDir/api-*`) räumt `cleanOldResponseStore()`.
Die Ablage ist die Quelle der Anzeige: ein Repository gibt sie als `observe…()` heraus und
füllt sie mit `refresh…()`; ein Fehler beim Auffrischen lässt den gespeicherten Stand stehen.
Jedes Fach liegt in eigener `…Row`-Form (`StoreRows.kt`), nie als Servermodell; eine
unverträgliche Änderung bekommt eine neue Fassung (`StoreShape.version`), ältere bleiben lesbar.
Dateien: `offline/OfflineStore.kt`, `offline/StoreShape.kt`, `data/repository/Fetch.kt`,
`data/cache/StoreArea.kt` · Tests: `CacheAreaTest`, `RepoCacheFallbackTest`, `StoreVersionTest`,
`FinanceStoreTest`

**Schema.** Wer das Room-Schema ändert, erhöht die Fassung, schreibt eine Migration und
checkt das Schema unter `core-offline/schemas` ein. Test: `StockMigrationTest`

**Eine Liste liest nur ihre eigene Änderung.** Room invalidiert je Tabelle; ein Beobachter einer
Liste beobachtet darum Revision und Stand dieser Liste (`observeMark`) und liest die Zeilen erst,
wenn sich diese bewegen. Jeder Schreibweg, der Zeilen ändert, erhöht die Revision; eine
unveränderte Liste vom Server schreibt keine Zeile. Dekodiert werden nur Zeilen, deren Text sich
geändert hat, und nur sie werden in die vorige Reihenfolge eingesetzt (`IncrementalList`). Dateien:
`offline/room/RoomStores.kt`, `offline/room/InventoryDatabase.kt`, `offline/IncrementalList.kt` · Tests:
`TargetedObservationTest`, `StoreObservationTest`, `IncrementalListTest`

**Teile, Sets und Minifiguren gleichen per Änderungsfeed ab.** Mit gehaltenem Cursor holt eine Aktualisierung
nur `/parts/changes`, `/sets/changes` bzw. `/minifigs/changes` und schreibt die geänderten Zeilen in einem Schritt (`applyRows`); der
Cursor liegt am Platz der Seiten-Tags und geht mit ihnen. Ohne Cursor oder bei `reset` kommt die Liste ganz. Der
Schlüssel der Zeile ist der des Servers (Minifiguren: Nummer getrimmt und klein), sonst trifft `removed` nichts.
Dateien: `data/repository/ChangesFetch.kt`, `offline/OfflineStore.kt` (`adoptChanges`) · Tests:
`PartsChangesTest`, `SetsChangesTest`, `FiguresChangesTest`, `PartialWriteTest`

**„Unverändert“ nur für den Stand des Servers.** Die gespeicherten Seiten-Tags (`stock_tag`)
gelten nur, solange die Liste der Server-Stand samt wartender Posten ist. Verlässt ein Posten
den Ausgang ohne Annahme, gehen die Tags seiner Liste (`ListTags.forget`). Dateien:
`data/repository/TaggedFetch.kt` (`refreshTagged`), `offline/ListTags.kt`, `datasync/Reconcile.kt` · Tests: `TaggedRefreshTest`

**Eine Eingabe überlebt ihre Seite.** Was jemand ändert, läuft im Bereich der App (`Writes`), ein verzögertes Feld
geht beim Verlassen der Seite sofort hinaus (`PendingInput`), und die Repositories lassen es nicht abbrechen
(`serialized`, `caughtUp`). Vor einem direkten Versuch liegt die Änderung im Ausgang (`direct`), damit ein Prozess, der
dabei stirbt, sie nicht verliert (`recoverAttempts`). Dateien: `state/ui/viewmodel/Writes.kt`, `data/repository/Fetch.kt`,
`offline/OutboxQueue.kt` · Tests: `WriteOutlivesScreenTest`, `PurchasesViewModelTest`, `OutboxStepsTest`

**Fehlende Teile werden nur aus einer ganzen Lesung gespeichert.** Die Bauliste eines Sets legt eine Liste ab, die von
jedem anderen Teil sagt, es sei da. Darum wird nichts gespeichert, wenn die abgelegte Liste, die Teile oder die Figuren
nicht lesbar waren oder mit `error` kamen; die neuste Liste eines Sets ersetzt die wartenden (`Editing.replaces`).
Dateien: `parts/ui/viewmodel/SetBuildListViewModel.kt`, `datacollection/MissingPartsRepositoryImpl.kt`,
`offline/room/RoomStores.kt` · Tests: `SetBuildListViewModelTest`, `MissingPartsRepositoryTest`, `OutboxStepsTest`

**Kein Schritt zählt doppelt.** Eine Aktualisierung kann einen wartenden Schritt schon enthalten. Er liegt nur über
einer Zeile, die noch auf der Fassung der Änderung steht (`Domain.overlay`); nach der Annahme übernimmt die Zeile die
Fassung des Servers nur, wenn sie diese ist, sonst gehen die Tags der Liste und sie kommt ganz. Dateien:
`offline/OfflineStore.kt`, `datasync/Reconcile.kt` · Test: `RefreshBeforeAcceptTest`

**Nicht Gesendetes gehört seinem Konto.** Eine abgelaufene Sitzung behält es unter dem Bereich des Kontos, und es geht
hinaus, sobald sich dasselbe Konto wieder anmeldet; nur die Frage beim Abmelden („Trotzdem abmelden“) und das Löschen
des Kontos geben es auf (`UnsentEdits`). Solange etwas übrig ist, wird der Ablageschlüssel nicht erneuert. Dateien:
`state/ui/Logout.kt`, `data/session/SessionCleanup.kt` · Tests: `LogoutOrderTest`, `LogoutCleansEverythingTest`, `OutboxStepsTest`

**Kein stilles Überschreiben.** Eine Änderung, die Felder überschreibt oder löscht, trägt die
Fassung, auf der sie gemacht wurde (`Editing.base`, `If-Match`); ein 409 `edit_conflict` wird
gehalten (`outbox_held`), nie verworfen, auch beim direkten Versuch (`directWithPrecondition`).
„Trotzdem übernehmen“ reiht neu ein, auf der Fassung des Servers und mit neuem Idempotency-Key.
Nach einer direkt angenommenen Änderung gilt die Fassung der Antwort. Dateien: `datasync/Reconcile.kt`, `data/repository/Precondition.kt`,
`offline/OutboxQueue.kt` · Test: `OutboxConflictTest`

**Ein Schlüssel lebt 72 Stunden.** Vor jedem Senden misst der Ausgang das Alter eines Postens; älter als
`keyExpiryHours` (`shared/idempotency.json`) weniger sechs Stunden wird er gehalten, nicht gesendet, und geht nur
als neue Änderung mit neuem Schlüssel hinaus. Versuche allein zählen nicht: gesperrt oder ohne Netz zählt keiner.
Datei: `datasync/Reconcile.kt` · Test: `OutboxKeyExpiryTest`

**Zeit aus einer Quelle.** Wandzeit über `Clock` (core-model, Hilt), Fristen über `Uptime` (core-auth); kein
direkter Aufruf der Systemuhren im Hauptcode. Prüfung: detekt `brickinventory: SystemTime`

**Der Anwendungs-Scope meldet, statt abzustürzen.** `@ApplicationScope` trägt `SupervisorJob` und
`applicationFailures`: Ein ungefangener Fehler eines Hintergrundauftrags geht ins Log und als Bericht in den
`CrashRecorder`, der Prozess läuft weiter. Keine detekt-Regel gegen ein blosses `launch`: Den Scope erkennt sie
nur am Namen (`area`, `scope`, `areas.application`), der Qualifier steht an der Einspritzstelle, und ein Zwang
zu `try` an jedem Aufruf wickelte genau die Fehler ein, die der Handler an einer Stelle meldet.
Datei: `data/di/CoroutinesModule.kt` · Test: `ApplicationScopeFailureTest`

## Zustand und Module

**Zustand nach Domänen.** `AppUiState` hält nur die Sitzung, jeder Bereich hat seinen Fluss;
wer nur einen Teil braucht, leitet ihn mit `map`/`combine` und `stateIn` im viewModelScope ab.
Jede Feature-Datei schreibt nur Felder ihrer Domäne; Ausnahmen stehen begründet im Test. Abmelden
leert jeden Bereich. Breite und Token-Freiheit von `AppUiState` prüft detekt (`brickinventory: StateWidth`).
Dateien: `session/AppUiState.kt`, `session/Session.kt` · Tests: `SessionStateTest`, `StateDomainBoundaryTest`,
`PartsViewModelTest`

**Abmelden räumt jedes ViewModel.** NavController und alle ViewModels unter `LockGate` liegen in einem
ViewModelStore je Sitzung (`SessionScope`, Schlüssel `AppViewModel.sessionGeneration`); eine Abmeldung leert ihn.
Ein ViewModel mit Nutzerdaten ist damit leer für das nächste Konto. Das ist der einzige Weg: Kein ViewModel setzt
sich selbst auf `Session.logouts` zurück (ein zweiter Weg liefe mit der Zeit auseinander).
Datei: `app/SessionScope.kt` · Test: `SessionScopeTest`

**Löschen mit Rückgängig über Bildschirme hinweg.** Reiter und Detailseite nutzen je ihr eigenes ViewModel und
teilen die Marke über `PendingDeletions` (kein `getBackStackEntry`, um ein fremdes ViewModel zu leihen). Eine
Marke gehört zur Sitzung: nach dem Abmelden ist sie weg und wird nie mit dem Token des nächsten Kontos gelöscht.
Datei: `state/ui/viewmodel/PendingDeletions.kt` · Test: `PendingDeletionsTest`

**Keine Testvorgaben im Hauptcode.** Ein `@Inject`-Konstruktor hat keine Standardwerte: Hilt nutzt sie nie,
und ein Test, der einen vergisst, prüfte ein anderes Verhalten als die App (etwa „nie gesperrt“). Testbauer
`test…()` liegen in den testFixtures (`data.testing`, `offline.testing`) oder, wo deren Klassenpfad nicht reicht, in den Tests.
Datei: `offline/testing/OfflineStores.kt` · Prüfung: detekt `brickinventory: InjectDefaults`

**Modulkanten (`ModuleEdges`).** app → feature-* → core-*, kein Bereich kennt einen anderen; die Kernmodule
in fester Schichtung (build-logic, `ModuleEdges`). Zustand und alles darunter ohne Compose
(`withoutUi`); die Bereiche bekommen die App nur als `AreaEnvironment` aus einzelnen
Flüssen und Rückrufen, nie den AppViewModel. Ein ViewModel liegt nur mit Grund in
core-state (`stateViewModels`).
Das Wire-Format liegt in core-contract (kennt core-model, nicht umgekehrt), als ein Satz
Typen, erzeugt aus `Web-App/docs/openapi-v2.json` (`contract/ContractSets.kt` und eine Datei je weiterem OpenAPI-Tag, nie von Hand;
Pflichtfelder einer Antwort ohne Vorgabe, Testbauer `test…()` in den testFixtures; Namen und
Fachtypen in `Web-App/scripts/generate/contract-kotlin-mapping.js`). Nur die Datenschicht (core-data-remote, core-data,
core-data-collection, core-data-sync, core-data-share) bindet es ein (`implementation`, `ModuleEdges.wireMarker`), die Ablage hält Fachtypen; jedes Repository gibt Fachtypen (`model.domain`)
zurück, ein `success: false` ist eine `Outcome.Failure.Refusal`.
Datei: `uishell/navigation/AreaEnvironment.kt` · Tests: `moduleEdgesCheck`, `detekt ForbiddenImport`

**Paket = Modul, höchstens 6000 Zeilen.** Jede Datei liegt im Paketstamm ihres Moduls (`core-data-remote` →
`ch.brickinventoryapp.dataremote`), auch Tests und testFixtures; ein Modul hält höchstens 6000 Zeilen Code in
`src/main`, erzeugter Code ausgenommen (docs/MODULES.md). Wer eine Worker-Klasse verschiebt, trägt den alten Namen
in `RENAMED_WORKERS` ein: WorkManager speichert ihn mit jedem Auftrag.
Datei: `datasync/services/RenamedWorkerFactory.kt` · Tests: `moduleEdgesCheck`, `detekt PackageFollowsModule`,
`RenamedWorkerFactoryTest`

**Bildschirme sind zustandslos.** Nur ein Composable `…Route` nimmt ein ViewModel und reicht
Zustand und eine `…Aktionen`-Schnittstelle weiter (detekt `brickinventory: ViewModelParameter`); `hiltViewModel()` steht nur in
einer `…Route` oder einem Navigationsziel (detekt `brickinventory: ViewModelInRoute`); so lässt sich jeder Bildschirm ohne Hilt
zeigen und prüfen. Geladen wird im ViewModel, sobald jemand den Zustand beobachtet: die Eingaben
(SavedStateHandle, Filter) sind StateFlows, der Zustand entsteht mit `combine`/`flatMapLatest` und
`stateIn(viewModelScope, WHILE_SHOWN, …)`, aufgefrischt wird mit `revalidated()`/`refreshingOn()`
(`state/ui/viewmodel/WhileShown.kt`, `RevalidatedTest`); nie per `LaunchedEffect` und ohne `Dispatchers` im
Composable (detekt `brickinventory: LoadInComposable`). Ein Dienst kommt als Parameter oder ViewModel, nie als
CompositionLocal; Locals nur für Theme, Layout und Plattform, Ausnahmen begründet in `config/detekt/detekt.yml`
(detekt `brickinventory: ServiceLocal`). Dialoge stehen in `ui/dialogs/`, ihr Aufruf samt Bedingung im
Navigationsaufbau; grosse Bildschirme teilen sich in `*Sections.kt` (detekt `LongMethod`).

**Delegierte Zustands-Properties** (`val state by …collectAsStateWithLifecycle()`) erlauben
keinen Smart Cast: den Wert in eine lokale Variable heben, nicht `?: ""`. Kein Test, der
Compiler meldet es.

## Listen und Rollen

**Rollpositionen.** Jeder Reiter mit Liste ruft `ScrollPositionKeeper(…)` im Ziel; der
Listenzustand liegt oberhalb des NavHost. Im Helfer: Merker `remember`, nie
`rememberSaveable`; der Melder hängt am Merker; `restored = true` erst **nach**
`scrollToItem`. Die Position liegt in einer Karte, nicht in einem StateFlow. Filterwechsel →
`forgetNow(…)`; Reiter antippen → `forgetTab(route)` **vor** der Navigation. Ausnahme:
der Katalog merkt sich seine Position selbst (`CatalogScreen.kt`).
Dateien: `ui/ScrollMemory.kt`, `AppNavigation.kt`, `MainScaffold.kt`,
`collection/ui/CollectionGraph.kt`, `parts/ui/PartsGraph.kt`, `finances/ui/FinancesGraph.kt` ·
Tests: `TabScrollPositionTest`, `ScrollPositionTest`, `TabOpensAtTopTest`

**Endlos-Scroll.** Die Ladesperre wird synchron vor dem `launch` gesetzt und in jedem
Ausgang gelöst; beim Anhängen werden bekannte Schlüssel ausgesiebt.
Datei: `collection/ui/Gallery.kt` · Test: `GalleryTest`

**Schlüssel.** Stehen `items(…, key = …)` und ein `item { }` in derselben Liste, trägt auch
dieser einen Schlüssel. Prüfung: detekt `brickinventory: KeyedLazyItems` (auch in `LazyListScope`-Erweiterungen;
was mehrere Erweiterungen zu einer Liste beitragen, sieht die Regel einzeln — dort Review)

**Ein Abschluss ist ein Übergang.** Nachgeladen wird nur, wenn vorher ein Import lief, nicht
solange „läuft nicht“ gilt. Datei: `account/csv/CsvImportViewModel.kt` · Test: `CsvStatusReloadTest`

## Dienste, Dateien, Caches

**Meldungen lokalisiert.** Texte aus den Ressourcen über
`AppLanguage.localizedContext(…)` (injiziert); `setSmallIcon()` nur mit monochromem Drawable.
Dateien: `datasync/services/service/CsvImportNotifier.kt`, `datasync/services/service/PdfExportNotifier.kt`,
`datasync/services/service/PdfExportManager.kt`, `data/util/AppCompatLanguage.kt` · Prüfung: Review

**Keine Vordergrunddienste.** CSV-Import und PDF-Export laufen nach dem Verlassen der App als
gewöhnliche Worker ohne `setForeground()` weiter und melden ihr Ende; `FOREGROUND_SERVICE`
nimmt das Manifest auch WorkManager weg. Dateien: `datasync/services/service/CsvImportWorker.kt`,
`datasync/services/service/PdfExportWorker.kt` · Tests: `LibraryComponentsTest`, `CsvImportWatchTest`,
`PdfFollowUpTest`

**Kein FileProvider.** Die Teileliste gibt nur der eigene `PartListsProvider` weiter:
nicht exportiert, Leserecht nur über die Auswahl des Systems, Klartext nur im Speicher
(Proxy-Deskriptor). Auf der Platte liegt sie mit AES-GCM verschlüsselt. Die Grösse kommt ohne Entschlüsseln
aus der Dateilänge (`PartListVault.size`); ist die Liste weg (Frist, Abmelden), entzieht
`PartListsProvider.revokeGrants` jedes Leserecht.
Dateien: `datasync/services/service/PartListsProvider.kt`, `data/util/PartListVault.kt` ·
Test: `PartListsStoreTest`

**Kein Selbst-Update.** Die App kommt über Google Play (Play App Signing mit dem bisherigen
App-Schlüssel, Bundle mit Upload-Schlüssel) und installiert nichts selbst: keine Berechtigung
`REQUEST_INSTALL_PACKAGES`, kein Installer-Empfänger, keine Prüfung einer Fassungsbeschreibung.
Tests: `LibraryComponentsTest`, `tools/manifest-check.test.js`

**Ein CSV-Statuspfad.** SSE zuerst, Polling nur als Rückfall, die Statuslogik in
`applyStatus()` samt Anlaufschutz. Dateien: `datasync/services/service/CsvImportWorker.kt`,
`data/stream/CsvImportSseClient.kt` · Test: `CsvImportWatchTest`

**PDF-Cache mit Budget.** `prunePdfCache()` hält `PDF_CACHE_BUDGET_BYTES`, älteste zuerst,
ohne die gerade angeforderte Datei. Datei: `finances/ui/pdf/InstructionLoader.kt` · Tests:
`InstructionStoreTest`

**Abmelden leert alle Caches**, den Bild-Speicher vor dem Bild-Plattencache.
Datei: `data/session/SessionCleanup.kt` · Prüfung: Review

**Ein ImageLoader**, im DI-Modul, nie in `onCreate()`. Dateien: `data/di/NetworkModule.kt`,
`MainActivity.kt` · Test: `SessionAndLifecycleTest`

**Polling am Lifecycle.** Jede getaktete Schleife eines Bildschirms in
`repeatOnLifecycle(STARTED)`. Dienste (CSV-Import, PDF-Export) und das Warten auf den
Serverstart takten nur, solange ihr Auftrag läuft, und enden mit ihm.
Datei: `management/ui/screens/MonitoringScreen.kt` · Test: `SessionAndLifecycleTest`

## Bedienung

**Abbrechen links, Hauptknopf rechts.** AlertDialog ordnet selbst; jede andere Reihe mit
Abbrechen und Hauptknopf ist eine `ButtonRow`. Jeder AlertDialog liegt auf
`windowSurface()`. Datei: `ui/components/Dialogs.kt` · Prüfung: detekt `brickinventory: AlertDialogSurface`
(Fläche), die Reihenfolge der Knöpfe Review

**Absenden ist nie gesperrt, weil etwas fehlt.** Der Hauptknopf bleibt antippbar, markiert
die falschen Felder und setzt den Cursor ins erste; gesperrt nur während des Sendens, dann
mit `lockedColors()` (4,5:1). Pflichtfelder laufen über `FormChecks`: geprüft beim Verlassen
des Felds, beim Absenden Fokus ins erste fehlende, Fehler als `error()`-Semantik und angesagt.
Dateien: `ui/components/FormChecks.kt`, `ui/components/PasswordSwitch.kt`, `ui/theme/LockedState.kt` ·
Tests: `PasswordSwitchTest`, `LockedContrastTest`, `ScaffoldAndFormTest`, `LoginFormChecksTest`,
`LocationFormChecksTest`, `PriceAlertsDisplayTest`

**Einfachwahl ist kein Chip.** Zwei bis vier Möglichkeiten: `SegmentChoice` (bei grosser Schrift
untereinander); mehr: `SelectionField`. Chips nur für Filter. Test: `UisRulesTest`

**Tippziel und Name.** Jedes antippbare Element der Hauptbildschirme hat 48 dp und einen Namen.
Jedes `clickable`/`combinedClickable` nennt `role` und `onClickLabel`, damit TalkBack sagt, was
passiert. Test: `TipTargetAndNameTest` · Prüfung: detekt `brickinventory: ClickSemantics`

**Jeder Bildschirmtest prüft die Bedienbarkeit.** Die Compose-Regeln der Tests kommen aus
`core-ui` (`ui/testing/AccessibleCompose.kt`) und schalten das Accessibility Test Framework
ein; jede Aktion prüft das ganze Fenster. Befunde werden behoben, nicht stummgeschaltet.
Prüfung: detekt `brickinventory: ComposeRuleWithChecks`

## Darstellung von Zahlen

**Preisverlauf.** Eine `0` vor `firstRealIndex` heisst „kein Wert“; die x-Position kommt
vom Datum; eine Skala für beide Linien. Die Rechnung liegt Compose-frei daneben.
Dateien: `uiinventory/ui/PriceChartMath.kt`, `uiinventory/ui/SetDetailComponents.kt` ·
Test: `PriceChartMathTest`

**Bewertung je Erfassung.** Jede Erfassung mit dem Marktpreis ihres Zustands; der Server
rechnet, die App rechnet nicht nach. Dateien: `finances/ui/screens/FinanceScreen.kt`,
`contract/ContractFinances.kt` · Test: `PriceHistorySerializationTest`

**Beträge sind Geld, Zeitpunkte Instant.** Fachtypen tragen Beträge als `Money`
(Zehntausendstel wie der Server), gerundet auf Rappen erst in der Anzeige; Zeitpunkte als
`Instant`, der Kalendertag ist der in UTC. Double und Text gibt es nur auf der Leitung.
Dateien: `model/domain/Money.kt`, `model/util/DateFormat.kt` · Test: `MoneyTest`

## Bau und Plattform

**SDK.** `compileSdk` = `targetSdk` (build-logic, `Sdk`), `minSdk` 30. Kein eigener
`BackHandler` ohne Gerätetest der Wischgeste (der der Detailspalte: `BackGestureOnTheDeviceTest`;
Erlaubnisliste in detekt `brickinventory: BackHandlerWithoutDeviceTest`);
kein `screenOrientation` oder `resizeableActivity`. Prüfung: detekt, sonst Review

**Zurück mit Vorschau.** Jede Seite des NavHost nutzt `AppTransitions`: Die Rückgeste spult
`popExit` mit dem Finger ab, die Seite darunter scheint durch, ein abgebrochener Wisch federt
zurück. Sheets sind `ModalBottomSheet` (Vorschau von Material). Test: `BackGestureOnTheDeviceTest`

**16-KB-Speicherseiten.** ML Kit bleibt unbundled, DataStore per `force` auf der
ausgerichteten Fassung, `useLegacyPackaging = false`, `graphics-path` direkt deklariert.
Belegt wird es nur am fertigen APK (CI). Prüfung: Review

**Debug-Fassung fest**, gesetzt über `androidComponents { onVariants … }` (build-logic, `AppRelease.kt`).
Prüfung: Review

**Stabil erklärt heisst unveränderlich.** Was `config/compose-stability.conf` als stabil erklärt (ganze Pakete
`model.data`, `model.domain`, `model.local` und einzelne Zustände), hat nur `val` mit unveränderlichen Typen; sonst
überspringt Compose eine Änderung. Die Regel liest die Liste aus der Datei selbst (`Detekt.kt`).
Prüfung: detekt `brickinventory: StableModelValues`

**Gespeicherte Namen von früher.** Was ältere Fassungen auf Deutsch auf die Platte oder in den Keystore schrieben
(Dateien, Schlüssel, Aliase, Zwecke, WorkManager-Namen), steht je Modul in einem `LegacyNames` und bleibt so; ein
neuer gespeicherter Name ist englisch. Umbenennen verlöre die Daten bestehender Installationen.
Dateien: `data/LegacyNames.kt`, `security/LegacyNames.kt`, `offline/LegacyNames.kt` · Prüfung: Review

**Kurze Kommentare.** Ein Kommentar im Produktivcode hat höchstens fünf Zeilen (ohne die Zeilen, die nur `/**`,
`/*` oder `*/` tragen; eine Folge von `//`-Zeilen zählt als ein Kommentar). Er sagt das Warum, die Geschichte
steht in der Commit-Nachricht. Erzeugte Dateien sind ausgenommen.
Prüfung: detekt `brickinventory: LongComment`

## Daten auf dem Gerät

**Geheim** heisst: Wer es hat, handelt im Namen des Nutzers oder löst Geld ein.
**Vertraulich**: privat, ohne Handlungsmacht.

| Klasse | Inhalt | Ablage |
|---|---|---|
| geheim | Token | nur AES-GCM mit Keystore-Schlüssel und AAD (`KeystoreTokenVault`); der Schlüssel früherer Fassungen wird nach dem Umschlüsseln gelöscht und nie neu angelegt (`KeystoreLegacyStockTest`); ein ohne Displaysperre erzeugter Schlüssel wird, sobald eine Sperre besteht, beim Start unter einen nur mit `setUnlockedDeviceRequired` erzeugten Alias umgeschlüsselt und gelöscht (`RekeyAfterScreenLockTest`); Abmelden löscht den Token-Schlüssel, solange kein Abmeldeauftrag ihn noch braucht (`LogoutCleansEverythingTest`) |
| geheim | Gast-Token geteilter Sammlungen | ein Geheimtext unter eigenem Keystore-Schlüssel (`GuestVault`, nur entsperrt), getrennt vom Konto-Token; weg mit „Entfernen“, beim Abmelden des Kontos, solange die Option dort an bleibt, und immer beim Löschen des Kontos (Schritt `GuestSharesStep` der Abmeldung; `ShareRepositoryTest`, `LogoutCleansEverythingTest`, `MorePageTest`); an einen Geräteschlüssel je Freigabe gebunden (`GuestKeys`, `GuestBindingTest`) |
| geheim | Anfrageschlüssel (signiert jede Anfrage mit Token) | nur im Keystore (TEE), nicht exportierbar, ohne Entsperr-Bedingung, damit Hintergrundarbeit signiert; Abmelden löscht ihn (`LogoutCleansEverythingTest`) |
| geheim | Gutschein-PIN, Passwörter, TOTP-Schlüssel, Wiederherstellungscodes | **nie** auf der Platte; die PIN wird vor dem Ablegen entfernt (`VouchersRepositoryImpl.withoutSecret`), ein Gutschein-PDF nur im Speicher (memfd) |
| vertraulich | Sets, Teile, Figuren, Merkliste, Preisalarme, Lagerorte, Bewertungen, Gewinn und Wertverlauf, Gutschein-Nummer und -Betrag, Kennzahlen, Katalog-Metadaten, Haushaltsstatus und -mitglieder (Room `bestand.db`), Ausgang | SQLCipher |
| vertraulich | Vorschaubilder, Bild-Zwischenspeicher, Bauanleitungen | `StoreCipher` (AES-GCM, Schlüssel aus dem Keystore umhüllt) |
| vertraulich | Server-Adresse, Benutzername, Herkunft des Tokens, Widget-Zahlen, Abmeldeaufträge (WorkManager), gescheiterte Entwertungen | `TrustCipher.encryptDetail`: eigener Schlüssel, nur entsperrt (`setUnlockedDeviceRequired`), überlebt das Abmelden; gesperrt heisst „später“, nie „weg“ (`TrustCipherTest`, `TokenVaultTest`, `JobStoreTest`) |
| vertraulich | Listen, Finanzen und Bilder einer geteilten Sammlung | **nie** auf der Platte: kein Room, kein Plattencache, der Share-Client hat keinen OkHttp-Cache (`ShareClients`, `ShareRepositoryTest`) |
| vertraulich | Konto- und Lagerortfilter | nur im Speicher (`ScopeFilterStorage`); Reste früherer Fassungen räumt `PlaintextLeftovers` (`PlaintextRemainderTest`) |
| vertraulich | Teileliste-PDF | `StoreCipher` (`PartListVault`); Klartext nur im Speicher, solange die Ziel-App über den `PartListsProvider` liest; nach 30 Minuten gelöscht |
| Integrität | Zertifikat-Pins, Schalter „Nutzer-CAs vertrauen“ | `TrustCipher`, überlebt das Abmelden, arbeitet auch gesperrt (jede TLS-Verbindung fragt); Eintragsnamen per HMAC, kein Host im Namen; unlesbar heisst „nicht vertraut“ (`TrustEncryptedTest`) |

Für alle: `allowBackup="false"`, ohne Cloud-Sicherung und Geräteumzug
(`NetworkSecurityTest`), beim Abmelden geleert (die Gast-Zugänge nur auf Wunsch oder mit dem Konto, nicht Gesendetes erst, wenn es aufgegeben ist), jede Ablage gehört Server und Konto
(`CacheAreaTest`). Ein neues Fach in `StockKind` ist rot, bis es hier eingeordnet ist.

## Bewusst getragen

- **Pin auf eine System-Wurzel:** Nach bestätigtem öffentlichem Zertifikat gilt für die
  Wurzel jede Kette, die die Systemprüfung annimmt; der Blatt-Pin verlangt zusätzlich den
  bekannten Serverschlüssel, ein neuer fragt immer (`CertificatePinTest`): zuerst den Server nach einem Nachweis mit
  der Anmeldung der App, dann den Nutzer (`ServerConfirmationTest`). Ob das System
  dabei Certificate Transparency auf dem eigenen TrustManager-Pfad der App durchsetzt, ist
  **nicht belegt**: `CertificatePinTest` läuft auf der JVM und zeigt nur, dass der Pin die
  Systemprüfung nicht umgeht. Ein Gerätetest bräuchte eine öffentlich vertraute Kette ohne
  SCT, die sich nicht herstellen lässt (nur System-Wurzeln unterliegen CT). Darum genügt
  ein Tipp nie (`CertificateUnresolved.transcriptNeeded`). Wer das ausschliessen will,
  betreibt eine eigene CA.
- **Keine Root- oder Integritätserkennung, auch unter Play:** Ein Play-Integrity-Urteil
  prüfte nur, wer den Schlüssel des Play-Kontos hat, nicht der selbst betriebene Server;
  Geräte ohne Google-Dienste fielen heraus. Heikle Schritte sichert die Key Attestation am
  Server, Geheimnisse liegen im Keystore oder gar nicht auf dem Gerät
  (`../docs/SECURITY-DESIGN.md`, „Android: resilience“).
- **Widget mit Sammlungswert:** vom Nutzer angelegt, nur eine Summe, beim Abmelden geleert.
- **Schritt-Schutz ohne Displaysperre:** Warnung, erst „Ungeschützt fortfahren“ öffnet;
  eine Bestätigung gilt 60 s und verfällt im Hintergrund.
- **Token ohne Nutzerauthentisierung:** Hintergrundarbeit (Preisalarm, Widget, Ausgang,
  Entwertung) braucht ihn; dagegen 90 Tage Höchstdauer, Rotation, Entwertung. Er liegt
  unter einem Schlüssel, der nur entsperrt arbeitet (`UnlockVault`); bei gesperrtem Gerät
  wird nicht getauscht (`TokenSwapTest`).
- **Anfrageschlüssel ohne Entsperr-Bedingung:** Ausgang, Widget und Preisalarm senden bei gesperrtem Gerät und
  brauchen dafür die Signatur. Wer Code mit der UID der App ausführt, kann ihn benutzen (nicht kopieren); ein
  Token, das das Gerät verlässt, nützt ohne ihn nichts, sobald das Konto ihn am Server hinterlegt hat.
- **Token-Schlüssel ohne Entsperr-Bedingung, wenn das Gerät keine Displaysperre hat:**
  Android 12–14 verweigert die Bedingung dort, ohne Ausweg könnte sich niemand ohne Sperre
  anmelden; ein Gerät ohne Sperre ist nie gesperrt, die Bedingung schützte nichts. Mit
  Sperre gibt es keinen Ausweg auf den schwächeren Schlüssel (`KeystoreTokenVault.create`).
  Die Einstellungen (App-Sperre) weisen auf einem Gerät ohne Sperre darauf hin.
- **Pins unter einem Schlüssel ohne Entsperr-Bedingung:** Die TLS-Prüfung braucht sie bei
  jeder Verbindung. Sie sind öffentlich (Fingerabdrücke), nur ihre Unverfälschtheit zählt;
  die Namen verraten den Server nicht.
- **Teileliste 30 Minuten abrufbar:** Verschlüsselt auf der Platte, aber die Ziel-App
  liest sie im Klartext und kann sie behalten; danach löscht die App ihre Kopie.
- **Anleitung über 64 MB in einer namenlosen Datei:** Ein memfd dieser Grösse kostete
  Arbeitsspeicher, den das System mit einem Kill zurückholte.
- **Endmarker im verschlüsselten Dateisystem:** Eine Kürzung genau auf einen früheren flush
  bleibt unentdeckt; sie setzt nur ein Journal zurück.
- **Merkliste, Gutscheine und Finanzen ohne If-Match:** Versionen führt der Server nur für
  manuelle Teile und Figuren (`precondition` in `src/contract/parts.ts` und `minifigs.ts`);
  für die übrigen Routen gibt es nichts, was die App mitschicken könnte. Eine Änderung aus
  der App, auch aus der Warteschlange (Merkliste), überschreibt dort eine gleichzeitige im
  Web: der letzte Schreiber gewinnt, ohne 409. Getragen, weil diese Einträge meist eine
  Person pflegt und eine Kollision eine Zahl oder Notiz betrifft, kein Lager; führt der
  Server dort Versionen ein, schickt die App sie wie bei Teilen mit (`PartsApi`).
- **Nach dem Prozesstod nur Filter und Ansicht:** Suche, Filter und Ansicht der Listen liegen
  im `SavedStateHandle` (Teile als ein `PartsFilter`, Figuren, Galerie, Merkliste, Finanzen,
  die Setnummern der Teileliste); Daten und Rollposition nicht, sie laden beim Beobachten
  nach. Konto- und Lagerortfilter bleiben nur im Speicher (vertraulich, siehe oben)
  (`PartsViewModelTest`).
