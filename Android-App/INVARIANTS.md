# Invariants — please read before making changes

*[Deutsch](INVARIANTEN.md) · English*

Rules that have already been broken in this project: one rule each, the files it
depends on, and the test that holds it. The history of a rule is in the commits
(`git log -S '<keyword>' -- Android-App/INVARIANTEN.md`, the German version; the long version last in 94184d8).
Whether the test still fully carries the rule is not checked by it; that every named file and every named
test exists is checked by `docPathsCheck` (runs with `moduleEdgesCheck`) in both language versions. If a test fails, the rule
is violated — fix the code, not the test.

## Camera

**Autofocus.** `CONTROL_AF_MODE_CONTINUOUS_PICTURE` is set on Preview **and** ImageAnalysis
(CameraX merges both into one request; if it is set on only one, the device
decides). No timed `startFocusAndMetering`; tap-to-focus only in the touch listener.
Exactly **one** touch listener (`setOnTouchListener` replaces), in the `factory`, with
`disableAutoCancel()`. Changes to this only with a device test.
Files: `collection/ui/screens/BarcodeScannerScreen.kt`, `BarcodeAnalyzer.kt`,
`login/ui/screens/SetupQr.kt` · Check: detekt `brickinventory: CameraFocus`

**CameraX 1.6.** `future.get()` and the whole binding are in the listener's `try` (from 1.4
CameraX throws when the camera is busy). The analysis stays `OUTPUT_IMAGE_FORMAT_YUV_420_888`; RGBA loads an
unaligned native library. Preview and analysis bind as one session that carries the focus mode.
File: `ui/screens/CameraSetup.kt` · Check: detekt `brickinventory: CameraBinding`

**Cleanup.** Whatever is created in `remember { }` and must be released (executor,
ML Kit client) needs `DisposableEffect { onDispose { … } }` that closes exactly this value.
Check: detekt `brickinventory: RememberedResource`

## Barcode and capture

**Double-click lock.** `confirmAddBarcode()` checks `add` (an `Operation`) first and sets it synchronously
**before** `viewModelScope.launch`; every exit and `cancelBarcode()` resets it. The
disabled button is only feedback, not protection.
Files: `collection/ui/viewmodel/EntryViewModel.kt`, `collection/ui/EntryStates.kt`,
`collection/ui/dialogs/BarcodeResultDialog.kt` · Test: `EntryViewModelTest`

**One barcode path.** Scanner → `vm.resolveBarcode()` → `SetCatalogRepository.resolveBarcode()`; no
second implementation. Test: `SessionAndLifecycleTest`

**Own flow.** Scanner and dialog fields lie in `BarcodeUiState`, not in
`AppUiState` (otherwise every intermediate state recomposes all tabs); signing out clears it.

**Unsuccessful scan.** The four paths without a set number set
`BarcodeUiState.requestManualEntry`; whoever includes the scanner opens their capture
and acknowledges. Test: `ManualEntryAfterScanTest`

**Two price fields.** Sets send `purchase_price`, parts and figures `unit_price`; the
body is created only via `changeForSet()` or `changeForPiece()`.
File: `contract/Supplements.kt` · Test: `PurchasesViewModelTest`

## Session and network

**HTTP 401.** `safeCall()` reports it as `Outcome.Failure.Rejected`; a `refresh…()` passes it
on and writes nothing into the store, which is cleared at sign-out; the interceptor reports only if a token went along
and it was the own server.
Files: `data/repository/Fetch.kt`, `network/di/ServerGuard.kt`, `dataapi/session/SessionExpiredSignal.kt`,
`session/SessionService.kt` · Test: `SessionAndLifecycleTest`

**Token only to the own origin** (scheme, host, port, base path). Whatever a response
triggers applies only to the session in which the request went out (generation of the
`TokenLimit`); redirects stay within the origin. Signing out invalidates at the server or
via `RedemptionWorker`; a locked keystore means “later”, never “signed out”.
Files: `network/di/ServerGuard.kt`, `dataremote/redemption/Redemption.kt`, `security/VaultFinding.kt` ·
Tests: `ServerSwitchTest`, `TokenSwapTest`, `RedirectTest`, `BasePathTest`,
`RedemptionTest`, `VaultLockTest`

**Every request with a token carries the proof.** The guard signs every request that carries the token, anew per hop
(redirect, rotation, resend), over the bytes that really go out (`RequestProof.buffered`), and the
path below the base path. The request key is a separate one (`KeystoreRequestKey`: TEE, without
user authentication, so that outbox and widget sign while locked), is created after every sign-in with the server's nonce
and goes out as a chain with `purpose: "request"`; signing out deletes it. While the server names the address the app
uses as its origin (/auth/me), the proof signs it too (version 3, `ProofOrigin`). A rejected proof
(`request_proof_*`) is retried exactly once, newly signed and without the origin, with the clock from the header `Date`.
Files: `network/di/ServerGuard.kt`, `network/util/RequestProof.kt`, `security/RequestKey.kt`,
`dataremote/account/RequestBindingImpl.kt` · Tests: `RequestSigningTest`, `RequestKeyBindingTest`,
`LogoutCleansEverythingTest`

**Step protection only with attestation.** The device key is created with the server's
nonce and goes out only as a chain; every refusal (also 404) stops, there is no
bare key and no fallback to a check on the device. The server lets vouchers without a
device key through to the route, which then requires a step-up proof
(`StepAction.lockWithoutKey`, `StepUpGate` in `VoucherSteps`). Created first in the
StrongBox, in the TEE only without a chip (`strongBoxFirst`).
Files: `auth/KeyBinding.kt`, `dataremote/account/StepBindingImpl.kt`,
`auth/StrongBoxFirst.kt` · Tests: `KeyBindingTest`, `StepBindingTest`,
`StrongBoxFirstTest`

**One OkHttp stack.** Outside core-data-remote and core-data-share no own `OkHttpClient.Builder()`: it
would bypass the guard (token, plain-text ban, 401). Different timeouts via `newBuilder()`
of the injected client (as the image and stream clients in core-data do). core-data-remote builds three foundations: server
(with guard), invalidation (without guard, with the job's token) and the server proof (without guard, names the token
only by a hash, six seconds); core-data-share the fourth, guest share
(without guard and without token, own pin per host, with the TLS rules of core-data-remote).
Files: `finances/ui/pdf/InstructionLoader.kt`, `dataremote/client/ServerClient.kt`, `dataremote/client/ServerProofClient.kt`, `datashare/ShareClients.kt` · Test: `InstructionDownloadTest`

**Outcome has two variants.** No `else` in a `when` over `Outcome`: a new
variant shall break the build where it must be handled.
File: `model/outcome/Outcome.kt` · Check: detekt `brickinventory: OutcomeWhenElse`

**Error messages in one place.** The data layer reports the kind of error, not a
sentence; the sentence is formed by `AppTexts.message()`, and the server's message takes precedence.
`technical` belongs in the log, never in the display. A screen state carries `Load<T>` for fetches,
`Operation` for actions (running, done, failed with `Message`), no finished sentence and
no `running: Boolean`; old forms are a review matter.
Tests: `AppTextsTest`, `LoadTest`, `OperationTest`

**Every kind of error has a text and a way out.** `errorTextId()` and `errorAction()` (`state/ui/ErrorTexts.kt`) map
every kind of `Outcome.Failure` without `else`: retry, sign in (`Rejected`) or settings
(`Plaintext`); `loadError()` passes the way out along in the `Load.Failure`.
Test: `FailureActionsTest`

**One Json configuration.** Server, store and cache read and write with `BrickJson`
(via DI as `Json`); no second `Json { }`, and `BrickJson` is named only by the DI module.
File: `model/json/BrickJson.kt` · Test: `BrickJsonTest` · Check: detekt `brickinventory: OneJson`

## Offline store

**The outbox lies in its own form.** A waiting item is stored as `InitialForm`
(version 1), never as a server request; an incompatible change gets a
new version next to it. Reading never writes; an unreadable item is reported as discarded via
`cleanUnreadable()`, never silently deleted.
Files: `offline/InitialForm.kt`, `offline/room/RoomStores.kt`, `datasync/Reconcile.kt` ·
Tests: `InitialFormTest`, `InventoryDatabaseTest`, `OutboxNotifierTest`

**One store.** Whatever should apply offline lies as a compartment (`StockKind`) in the Room store,
also a single response without a list (`refreshSingle()`); no second disk store
next to it. The former one (`noBackupFilesDir/api-*`) is cleaned up by `cleanOldResponseStore()`.
The store is the source of the display: a repository hands it out as `observe…()` and
fills it with `refresh…()`; an error while refreshing leaves the stored state in place.
Every compartment lies in its own `…Row` form (`StoreRows.kt`), never as a server model; an
incompatible change gets a new version (`StoreShape.version`), and older ones stay readable.
Files: `offline/OfflineStore.kt`, `offline/StoreShape.kt`, `data/repository/Fetch.kt`,
`data/cache/StoreArea.kt` · Tests: `CacheAreaTest`, `RepoCacheFallbackTest`, `StoreVersionTest`,
`FinanceStoreTest`

**Schema.** Whoever changes the Room schema increments the version, writes a migration and
checks the schema in under `core-offline/schemas`. Test: `StockMigrationTest`

**A list reads only its own change.** Room invalidates per table; an observer of a
list therefore observes revision and state of this list (`observeMark`) and only reads the rows
when these move. Every write path that changes rows increments the revision; an
unchanged list from the server writes no row. Only rows whose text has
changed are decoded, and only they are put into the previous order (`IncrementalList`). Files:
`offline/room/RoomStores.kt`, `offline/room/InventoryDatabase.kt`, `offline/IncrementalList.kt` · Tests:
`TargetedObservationTest`, `StoreObservationTest`, `IncrementalListTest`

**Parts, sets and minifigures reconcile through a change feed.** With a held cursor a refresh fetches
only `/parts/changes`, `/sets/changes` or `/minifigs/changes` and writes the changed rows in one step (`applyRows`); the
cursor lies in the place of the page tags and goes with them. Without a cursor or on `reset` the whole list comes. The
key of the row is the server's (minifigures: number trimmed and lower case), otherwise `removed` hits nothing.
Files: `data/repository/ChangesFetch.kt`, `offline/OfflineStore.kt` (`adoptChanges`) · Tests:
`PartsChangesTest`, `SetsChangesTest`, `FiguresChangesTest`, `PartialWriteTest`

**“Unchanged” only for the server's state.** The stored page tags (`stock_tag`)
apply only as long as the list is the server state plus waiting items. If an item leaves
the outbox without acceptance, the tags of its list go (`ListTags.forget`). Files:
`data/repository/TaggedFetch.kt` (`refreshTagged`), `offline/ListTags.kt`, `datasync/Reconcile.kt` · Tests: `TaggedRefreshTest`

**A write outlives its screen.** What a person changed runs in the application scope (`Writes`), a debounced field
is sent at once when the page goes (`PendingInput`), and the repositories do not let it be cancelled
(`serialized`, `caughtUp`). Before an online attempt the edit lies in the outbox (`direct`), so a process that dies
during it does not lose it (`recoverAttempts`). Files: `state/ui/viewmodel/Writes.kt`, `data/repository/Fetch.kt`,
`offline/OutboxQueue.kt` · Tests: `WriteOutlivesScreenTest`, `PurchasesViewModelTest`, `OutboxStepsTest`

**Missing parts are saved only from a whole reading.** The build list of a set stores a list that says of every other
part that it is there. So nothing is saved when the stored list, the parts or the figures could not be read, or came
with `error`; the newest list of a set replaces the ones waiting (`Editing.replaces`). Files:
`parts/ui/viewmodel/SetBuildListViewModel.kt`, `datacollection/MissingPartsRepositoryImpl.kt`,
`offline/room/RoomStores.kt` · Tests: `SetBuildListViewModelTest`, `MissingPartsRepositoryTest`, `OutboxStepsTest`

**No step counts twice.** A refresh can already hold a waiting step. It is laid only over a row still on the edit's
version (`Domain.overlay`); once accepted the row takes the server's version only if it is that row, otherwise
the list's tags go and it is fetched whole. Files: `offline/OfflineStore.kt`, `datasync/Reconcile.kt` ·
Test: `RefreshBeforeAcceptTest`

**Unsent edits belong to their account.** An expired session keeps them under the account's area and they go out after
the same account signs in again; only the sign-out question („Trotzdem abmelden“) and deleting the account give them
up (`UnsentEdits`). While some are left, the store key is not renewed. Files: `state/ui/Logout.kt`,
`data/session/SessionCleanup.kt` · Tests: `LogoutOrderTest`, `LogoutCleansEverythingTest`, `OutboxStepsTest`

**No silent overwriting.** A change that overwrites or deletes fields carries the
version it was made on (`Editing.base`, `If-Match`); a 409 `edit_conflict` is
held (`outbox_held`), never discarded, also for the direct attempt (`directWithPrecondition`).
“Apply anyway” queues anew, on the server's version and with a new idempotency key.
After a directly accepted change the version of the response applies. Files: `datasync/Reconcile.kt`, `data/repository/Precondition.kt`,
`offline/OutboxQueue.kt` · Test: `OutboxConflictTest`

**A key lives 72 hours.** Before every send the outbox measures the age of an item; older than
`keyExpiryHours` (`shared/idempotency.json`) minus six hours, it is held, not sent, and goes out only
as a new change with a new key. Attempts alone do not count: while locked or without a network none counts.
File: `datasync/Reconcile.kt` · Test: `OutboxKeyExpiryTest`

**Time from one source.** Wall time via `Clock` (core-model, Hilt), deadlines via `Uptime` (core-auth); no
direct call of the system clocks in the main code. Check: detekt `brickinventory: SystemTime`

**The application scope reports instead of crashing.** `@ApplicationScope` carries `SupervisorJob` and
`applicationFailures`: an uncaught error of a background job goes into the log and as a report into the
`CrashRecorder`, and the process keeps running. No detekt rule against a bare `launch`: it would recognise the scope
only by name (`area`, `scope`, `areas.application`), the qualifier is at the injection point, and forcing
`try` at every call would wrap exactly the errors that the handler reports in one place.
File: `data/di/CoroutinesModule.kt` · Test: `ApplicationScopeFailureTest`

## State and modules

**State by domain.** `AppUiState` holds only the session, every area has its flow;
whoever needs only a part derives it with `map`/`combine` and `stateIn` in the viewModelScope.
Every feature file writes only fields of its domain; exceptions are justified in the test. Signing out
clears every area. Width and token freedom of `AppUiState` are checked by detekt (`brickinventory: StateWidth`).
Files: `session/AppUiState.kt`, `session/Session.kt` · Tests: `SessionStateTest`, `StateDomainBoundaryTest`,
`PartsViewModelTest`

**Signing out clears every ViewModel.** NavController and all ViewModels under `LockGate` lie in one
ViewModelStore per session (`SessionScope`, key `AppViewModel.sessionGeneration`); a sign-out clears it.
A ViewModel with user data is thus empty for the next account. This is the only way: no ViewModel resets
itself on `Session.logouts` (a second way would drift apart over time).
File: `app/SessionScope.kt` · Test: `SessionScopeTest`

**Delete with undo across screens.** Tab and detail page each use their own ViewModel and
share the mark via `PendingDeletions` (no `getBackStackEntry` to borrow a foreign ViewModel). A
mark belongs to the session: after signing out it is gone and is never deleted with the next account's token.
File: `state/ui/viewmodel/PendingDeletions.kt` · Test: `PendingDeletionsTest`

**No test defaults in the main code.** An `@Inject` constructor has no default values: Hilt never uses them,
and a test that forgets one would check a different behaviour from the app (such as “never locked”). Test builders
`test…()` lie in the testFixtures (`data.testing`, `offline.testing`) or, where their class path is not enough, in the tests.
File: `offline/testing/OfflineStores.kt` · Check: detekt `brickinventory: InjectDefaults`

**Module edges (`ModuleEdges`).** app → feature-* → core-*, no area knows another; the core modules
in a fixed layering (build-logic, `ModuleEdges`). State and everything below without Compose
(`withoutUi`); the areas get the app only as an `AreaEnvironment` of individual
flows and callbacks, never the AppViewModel. A ViewModel lies in
core-state only with a reason (`stateViewModels`).
The wire format lies in core-contract (knows core-model, not the other way round), as one set of
types, generated from `Web-App/docs/openapi-v2.json` (`contract/ContractSets.kt` and one file per further OpenAPI tag, never by hand;
mandatory fields of a response without a default, test builders `test…()` in the testFixtures; names and
domain types in `Web-App/scripts/generate/contract-kotlin-mapping.js`). Only the data layer (core-data-remote, core-data,
core-data-collection, core-data-sync, core-data-share) includes it (`implementation`, `ModuleEdges.wireMarker`), the store holds domain types; every repository returns domain types (`model.domain`),
and a `success: false` is an `Outcome.Failure.Refusal`.
File: `uishell/navigation/AreaEnvironment.kt` · Tests: `moduleEdgesCheck`, `detekt ForbiddenImport`

**Package = module, at most 6000 lines.** Every file lies in the package stem of its module (`core-data-remote` →
`ch.brickinventoryapp.dataremote`), tests and testFixtures too; a module holds at most 6000 lines of code in
`src/main`, generated code exempt (docs/MODULES.md). Whoever moves a worker class enters the old name
in `RENAMED_WORKERS`: WorkManager stores it with every job.
File: `datasync/services/RenamedWorkerFactory.kt` · Tests: `moduleEdgesCheck`, `detekt PackageFollowsModule`,
`RenamedWorkerFactoryTest`

**Screens are stateless.** Only a composable `…Route` takes a ViewModel and passes on
state and an `…Aktionen` interface (detekt `brickinventory: ViewModelParameter`); `hiltViewModel()` appears only in
a `…Route` or a navigation destination (detekt `brickinventory: ViewModelInRoute`); this way every screen can be shown
and checked without Hilt. Loading happens in the ViewModel as soon as someone observes the state: the inputs
(SavedStateHandle, filters) are StateFlows, the state is created with `combine`/`flatMapLatest` and
`stateIn(viewModelScope, WHILE_SHOWN, …)`, refreshing with `revalidated()`/`refreshingOn()`
(`state/ui/viewmodel/WhileShown.kt`, `RevalidatedTest`); never via `LaunchedEffect` and without `Dispatchers` in the
composable (detekt `brickinventory: LoadInComposable`). A service comes as a parameter or ViewModel, never as a
CompositionLocal; locals only for theme, layout and platform, exceptions justified in `config/detekt/detekt.yml`
(detekt `brickinventory: ServiceLocal`). Dialogs live in `ui/dialogs/`, their call including the condition in the
navigation set-up; large screens split into `*Sections.kt` (detekt `LongMethod`).

**Delegated state properties** (`val state by …collectAsStateWithLifecycle()`) allow
no smart cast: lift the value into a local variable, not `?: ""`. No test; the
compiler reports it.

## Lists and roles

**Scroll positions.** Every tab with a list calls `ScrollPositionKeeper(…)` in the destination; the
list state lies above the NavHost. In the helper: memo `remember`, never
`rememberSaveable`; the reporter hangs on the memo; `restored = true` only **after**
`scrollToItem`. The position lies in a map, not in a StateFlow. Filter change →
`forgetNow(…)`; tapping a tab → `forgetTab(route)` **before** navigating. Exception:
the catalogue remembers its position itself (`CatalogScreen.kt`).
Files: `ui/ScrollMemory.kt`, `AppNavigation.kt`, `MainScaffold.kt`,
`collection/ui/CollectionGraph.kt`, `parts/ui/PartsGraph.kt`, `finances/ui/FinancesGraph.kt` ·
Tests: `TabScrollPositionTest`, `ScrollPositionTest`, `TabOpensAtTopTest`

**Endless scroll.** The loading lock is set synchronously before the `launch` and released on every
exit; when appending, known keys are filtered out.
File: `collection/ui/Gallery.kt` · Test: `GalleryTest`

**Keys.** If `items(…, key = …)` and an `item { }` are in the same list, the
latter also carries a key. Check: detekt `brickinventory: KeyedLazyItems` (also in `LazyListScope` extensions;
what several extensions contribute to one list the rule sees one by one — review there)

**A completion is a transition.** Reloading happens only if an import ran before, not
as long as “not running” applies. File: `account/csv/CsvImportViewModel.kt` · Test: `CsvStatusReloadTest`

## Services, files, caches

**Notifications localised.** Texts from the resources via
`AppLanguage.localizedContext(…)` (injected); `setSmallIcon()` only with a monochrome drawable.
Files: `datasync/services/service/CsvImportNotifier.kt`, `datasync/services/service/PdfExportNotifier.kt`,
`datasync/services/service/PdfExportManager.kt`, `data/util/AppCompatLanguage.kt` · Check: review

**No foreground services.** CSV import and PDF export keep running after leaving the app as
ordinary workers without `setForeground()` and report their end; the manifest takes `FOREGROUND_SERVICE`
away from WorkManager too. Files: `datasync/services/service/CsvImportWorker.kt`,
`datasync/services/service/PdfExportWorker.kt` · Tests: `LibraryComponentsTest`, `CsvImportWatchTest`,
`PdfFollowUpTest`

**No FileProvider.** The parts list is handed on only by the own `PartListsProvider`:
not exported, read permission only via the system's chooser, plain text only in memory
(proxy descriptor). On disk it lies encrypted with AES-GCM. The size comes without decryption
from the file length (`PartListVault.size`); if the list is gone (deadline, sign-out),
`PartListsProvider.revokeGrants` withdraws every read permission.
Files: `datasync/services/service/PartListsProvider.kt`, `data/util/PartListVault.kt` ·
Test: `PartListsStoreTest`

**No self-update.** The app comes via Google Play (Play App Signing with the existing
app key, bundle with the upload key) and installs nothing itself: no permission
`REQUEST_INSTALL_PACKAGES`, no installer receiver, no check of a version description.
Tests: `LibraryComponentsTest`, `tools/manifest-check.test.js`

**One CSV status path.** SSE first, polling only as a fallback, the status logic in
`applyStatus()` including start-up protection. Files: `datasync/services/service/CsvImportWorker.kt`,
`data/stream/CsvImportSseClient.kt` · Test: `CsvImportWatchTest`

**PDF cache with a budget.** `prunePdfCache()` keeps `PDF_CACHE_BUDGET_BYTES`, oldest first,
without the file just requested. File: `finances/ui/pdf/InstructionLoader.kt` · Tests:
`InstructionStoreTest`

**Signing out clears all caches**, the image memory before the image disk cache.
File: `data/session/SessionCleanup.kt` · Check: review

**One ImageLoader**, in the DI module, never in `onCreate()`. Files: `data/di/NetworkModule.kt`,
`MainActivity.kt` · Test: `SessionAndLifecycleTest`

**Polling bound to the lifecycle.** Every timed loop of a screen in
`repeatOnLifecycle(STARTED)`. Services (CSV import, PDF export) and waiting for the
server start tick only as long as their job runs, and end with it.
File: `management/ui/screens/MonitoringScreen.kt` · Test: `SessionAndLifecycleTest`

## Interaction

**Cancel on the left, main button on the right.** AlertDialog orders by itself; every other row with
cancel and main button is a `ButtonRow`. Every AlertDialog lies on
`windowSurface()`. File: `ui/components/Dialogs.kt` · Check: detekt `brickinventory: AlertDialogSurface`
(surface), the order of the buttons by review

**Submitting is never disabled because something is missing.** The main button stays tappable, marks
the wrong fields and puts the cursor into the first; disabled only while sending, then
with `lockedColors()` (4.5:1). Required fields go through `FormChecks`: checked when leaving
the field, on submit the focus goes to the first missing one, errors as `error()` semantics and announced.
Files: `ui/components/FormChecks.kt`, `ui/components/PasswordSwitch.kt`, `ui/theme/LockedState.kt` ·
Tests: `PasswordSwitchTest`, `LockedContrastTest`, `ScaffoldAndFormTest`, `LoginFormChecksTest`,
`LocationFormChecksTest`, `PriceAlertsDisplayTest`

**A single choice is not a chip.** Two to four options: `SegmentChoice` (with large font
one below the other); more: `SelectionField`. Chips only for filters. Test: `UisRulesTest`

**Touch target and name.** Every tappable element of the main screens has 48 dp and a name.
Every `clickable`/`combinedClickable` names `role` and `onClickLabel`, so that TalkBack says what
happens. Test: `TipTargetAndNameTest` · Check: detekt `brickinventory: ClickSemantics`

**Every screen test checks accessibility.** The Compose rules of the tests come from
`core-ui` (`ui/testing/AccessibleCompose.kt`) and switch on the Accessibility Test Framework;
every action checks the whole window. Findings are fixed, not muted.
Check: detekt `brickinventory: ComposeRuleWithChecks`

## Display of numbers

**Price history.** A `0` before `firstRealIndex` means “no value”; the x position comes
from the date; one scale for both lines. The calculation lies next to it, free of Compose.
Files: `uiinventory/ui/PriceChartMath.kt`, `uiinventory/ui/SetDetailComponents.kt` ·
Test: `PriceChartMathTest`

**Valuation per acquisition.** Every acquisition with the market price of its condition; the server
calculates, the app does not recalculate. Files: `finances/ui/screens/FinanceScreen.kt`,
`contract/ContractFinances.kt` · Test: `PriceHistorySerializationTest`

**Amounts are money, points in time Instant.** Domain types carry amounts as `Money`
(ten-thousandths like the server), rounded to centimes only in the display; points in time as
`Instant`, the calendar day is the one in UTC. Double and text exist only on the wire.
Files: `model/domain/Money.kt`, `model/util/DateFormat.kt` · Test: `MoneyTest`

## Build and platform

**SDK.** `compileSdk` = `targetSdk` (build-logic, `Sdk`), `minSdk` 30. No own
`BackHandler` without a device test of the swipe gesture (that of the detail pane: `BackGestureOnTheDeviceTest`;
allow list in detekt `brickinventory: BackHandlerWithoutDeviceTest`);
no `screenOrientation` or `resizeableActivity`. Check: detekt, otherwise review

**Predictive back.** Every page of the NavHost uses `AppTransitions`: the back gesture scrubs
`popExit` with the finger, the page underneath shows through, a cancelled swipe springs
back. Sheets are `ModalBottomSheet` (preview from Material). Test: `BackGestureOnTheDeviceTest`

**16 KB memory pages.** ML Kit stays unbundled, DataStore via `force` on the
aligned version, `useLegacyPackaging = false`, `graphics-path` declared directly.
It is proven only on the finished APK (CI). Check: review

**Debug version fixed**, set via `androidComponents { onVariants … }` (build-logic, `AppRelease.kt`).
Check: review

**Declared stable means immutable.** What `config/compose-stability.conf` declares stable (whole packages
`model.data`, `model.domain`, `model.local` and individual states) has only `val` with immutable types; otherwise
Compose skips a change. The rule reads the list from the file itself (`Detekt.kt`).
Check: detekt `brickinventory: StableModelValues`

**Stored names from earlier.** What older versions wrote to disk or into the keystore in German
(files, keys, aliases, purposes, WorkManager names) is listed per module in a `LegacyNames` and stays so; a
new stored name is English. Renaming would lose the data of existing installations.
Files: `data/LegacyNames.kt`, `security/LegacyNames.kt`, `offline/LegacyNames.kt` · Check: review

**Short comments.** A comment in production code has at most five lines (without the lines that only carry `/**`,
`/*` or `*/`; a run of `//` lines counts as one comment). It says the why, the history
lives in the commit message. Generated files are exempt.
Check: detekt `brickinventory: LongComment`

## Data on the device

**Secret** means: whoever has it acts on behalf of the user or redeems money.
**Confidential**: private, without power to act.

| Class | Content | Storage |
|---|---|---|
| secret | Token | only AES-GCM with a keystore key and AAD (`KeystoreTokenVault`); the key of earlier versions is deleted after re-wrapping and never created again (`KeystoreLegacyStockTest`); a key created without a screen lock is re-wrapped at start, as soon as a lock exists, under an alias created only with `setUnlockedDeviceRequired`, and deleted (`RekeyAfterScreenLockTest`); signing out deletes the token key as long as no sign-out job still needs it (`LogoutCleansEverythingTest`) |
| secret | Guest token of shared collections | one ciphertext under a separate keystore key (`GuestVault`, only unlocked), separate from the account token; gone with “Remove”, at the account's sign-out as long as the option stays on there, and always when the account is deleted (step `GuestSharesStep` of the sign-out; `ShareRepositoryTest`, `LogoutCleansEverythingTest`, `MorePageTest`); bound to one device key per share (`GuestKeys`, `GuestBindingTest`) |
| secret | Request key (signs every request with a token) | only in the keystore (TEE), not exportable, without an unlock condition so that background work can sign; signing out deletes it (`LogoutCleansEverythingTest`) |
| secret | Voucher PIN, passwords, TOTP keys, recovery codes | **never** on disk; the PIN is removed before storing (`VouchersRepositoryImpl.withoutSecret`), a voucher PDF only in memory (memfd) |
| confidential | Sets, parts, figures, wanted list, price alerts, storage locations, valuations, profit and value history, voucher number and amount, figures, catalogue metadata, household status and members (Room `bestand.db`), outbox | SQLCipher |
| confidential | Thumbnails, image cache, building instructions | `StoreCipher` (AES-GCM, key wrapped from the keystore) |
| confidential | Server address, user name, origin of the token, widget figures, sign-out jobs (WorkManager), failed invalidations | `TrustCipher.encryptDetail`: own key, only unlocked (`setUnlockedDeviceRequired`), survives signing out; locked means “later”, never “gone” (`TrustCipherTest`, `TokenVaultTest`, `JobStoreTest`) |
| confidential | Lists, finances and images of a shared collection | **never** on disk: no Room, no disk cache, the share client has no OkHttp cache (`ShareClients`, `ShareRepositoryTest`) |
| confidential | Account and storage location filters | only in memory (`ScopeFilterStorage`); leftovers of earlier versions are cleaned up by `PlaintextLeftovers` (`PlaintextRemainderTest`) |
| confidential | Parts list PDF | `StoreCipher` (`PartListVault`); plain text only in memory while the target app reads via the `PartListsProvider`; deleted after 30 minutes |
| integrity | Certificate pins, switch “Trust user CAs” | `TrustCipher`, survives signing out, also works while locked (every TLS connection asks); entry names via HMAC, no host in the name; unreadable means “not trusted” (`TrustEncryptedTest`) |

For all: `allowBackup="false"`, without cloud backup and device transfer
(`NetworkSecurityTest`), cleared at sign-out (the guest accesses only on request or with the account, unsent edits only once given up), every store belongs to server and account
(`CacheAreaTest`). A new compartment in `StockKind` is red until it is classified here.

<a id="bewusst-getragen"></a>

## Carried on purpose

- **Pin on a system root:** after a confirmed public certificate, every chain that the system check
  accepts applies for the root; the leaf pin additionally requires the
  known server key, and a new one always asks (`CertificatePinTest`): first the server for a proof with the app's
  sign-in, then the user (`ServerConfirmationTest`). Whether the system
  enforces Certificate Transparency on the app's own TrustManager path is
  **not established**: `CertificatePinTest` runs on the JVM and only shows that the pin does not bypass the
  system check. A device test would need a publicly trusted chain without
  SCT, which cannot be produced (only system roots are subject to CT). Therefore
  a tap is never enough (`CertificateUnresolved.transcriptNeeded`). Whoever wants to rule this out
  runs an own CA.
- **No root or integrity detection, also under Play:** a Play Integrity verdict
  could only be checked by whoever has the Play account's key, not by the self-hosted server;
  devices without Google services would drop out. Sensitive steps are secured by key attestation on the
  server, secrets lie in the keystore or not on the device at all
  (`../docs/SECURITY-DESIGN.md`, “Android: resilience”).
- **Widget with the collection value:** created by the user, only a sum, cleared at sign-out.
- **Step protection without a screen lock:** a warning; only “Continue unprotected” opens;
  a confirmation applies for 60 s and expires in the background.
- **Token without user authentication:** background work (price alert, widget, outbox,
  invalidation) needs it; against this a 90-day maximum lifetime, rotation, invalidation. It lies
  under a key that works only while unlocked (`UnlockVault`); while the device is locked
  no exchange happens (`TokenSwapTest`).
- **Request key without an unlock condition:** outbox, widget and price alert send while the device is locked and
  need the signature for this. Whoever executes code with the app's UID can use it (not copy it); a
  token that leaves the device is useless without it once the account has deposited it at the server.
- **Token key without an unlock condition if the device has no screen lock:**
  Android 12–14 refuses the condition there; without a way out nobody without a lock could
  sign in; a device without a lock is never locked, so the condition would protect nothing. With a
  lock there is no way out to the weaker key (`KeystoreTokenVault.create`).
  The settings (app lock) point this out on a device without a lock.
- **Pins under a key without an unlock condition:** the TLS check needs them at
  every connection. They are public (fingerprints), only their integrity counts;
  the names do not reveal the server.
- **Parts list retrievable for 30 minutes:** encrypted on disk, but the target app
  reads it in plain text and can keep it; afterwards the app deletes its copy.
- **Instructions above 64 MB in a nameless file:** a memfd of this size would cost
  working memory that the system would reclaim with a kill.
- **End marker in the encrypted file system:** a truncation exactly at an earlier flush
  stays undetected; it only resets a journal.
- **Wanted list, vouchers and finances without If-Match:** the server keeps versions only for
  manual parts and figures (`precondition` in `src/contract/parts.ts` and `minifigs.ts`);
  for the other routes there is nothing the app could send along. A change from
  the app, also from the queue (wanted list), overwrites a simultaneous one on the
  web there: the last writer wins, without 409. Carried because these entries are mostly maintained by one
  person and a collision affects a number or note, not stock; if the
  server introduces versions there, the app sends them along as for parts (`PartsApi`).
- **After the process dies only filters and view:** search, filters and view of the lists lie
  in the `SavedStateHandle` (parts as one `PartsFilter`, figures, gallery, wanted list, finances,
  the set numbers of the parts list); data and scroll position do not, they load when
  observed. Account and storage location filters stay only in memory (confidential, see above)
  (`PartsViewModelTest`).
