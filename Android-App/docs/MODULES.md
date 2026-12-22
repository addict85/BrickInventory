# Modules

*[Deutsch](MODULES.de.md) · English*

The Gradle modules, their package and what they may do. The edges are checked by `moduleEdgesCheck`.

## Modules

Dependencies only in this direction: `app → feature-* → core-*`; no area
knows another, without exception; what several areas show lies in the core module
`core-ui` (package `uiinventory`). The rule is written once in
`build-logic/convention/src/main/kotlin/ch/brickinventoryapp/buildlogic/edges/ModuleEdges.kt`:
the task `moduleEdgesCheck` (attached to `check`, in the CI for all modules) checks the
edges from the build files against this rule; `ModuleEdges.withoutUi` forbids Compose
in the modules below the state already when the plugin is applied. The rule itself is checked by
table tests (`build-logic/convention/src/test/.../ModuleEdgesTest.kt`); `./gradlew moduleEdgesCheck`
runs them before the modules.

The common Android block is set by convention plugins from `build-logic/`
(a separate Gradle build, included in `settings.gradle.kts`, plugin IDs in the
version catalogue). A module script only names its plugins, the namespace, its
module edges and real additional dependencies:

| Plugin | sets |
| --- | --- |
| `brickinventory.android.library` | `com.android.library`, compileSdk/minSdk from `Sdk.kt`, Java and Kotlin 17 |
| `brickinventory.android.application` | the same for `com.android.application`, plus targetSdk, versionCode/-name from Git, signing from the environment and `BrickInventory.apk` (`AppRelease.kt`) |
| `brickinventory.android.unittests` | JVM tests without `isReturnDefaultValues` (Android without Robolectric throws), full stack in the log, group `unit-tests` |
| `brickinventory.android.compose` | Compose compiler, `buildFeatures.compose`, BOM and group `compose` |
| `brickinventory.android.hilt` | KSP, Hilt, `hilt-android` and `hilt-compiler` |
| `brickinventory.android.feature` | the four above, `core-ktx`, navigation, Robolectric and Compose test libraries including test resources — one area |
| `brickinventory.detekt` | task `detekt` (rules in `config/detekt/detekt.yml`, per module additionally `config/detekt/modules/<module>.yml`, e.g. the import boundary of `core-ui`; `baseline.xml` stays empty); comes with library/application/jvm.library |
| `brickinventory.jvm.library` | `org.jetbrains.kotlin.jvm`, Java and Kotlin 17, test log, detekt — for `core-model`, `core-ui-state`, `core-contract` and `core-data-api` |
| `brickinventory.root` | in the root project: `docPathsCheck` (every file and every test named in INVARIANTS.md and MODULES.md exists), runs with `moduleEdgesCheck` |

All conventions compile Kotlin with `allWarningsAsErrors`: a warning breaks the build; where one must stay,
a `@Suppress` with a reason stands at the place.

No convention enters module edges (`project(":…")`); they are in the module's
script, and the convention only checks them. An SDK jump is one line in
`build-logic/convention/src/main/kotlin/ch/brickinventoryapp/buildlogic/Sdk.kt`.
`core-model`, `core-ui-state`, `core-contract` and `core-data-api` stay pure Kotlin (`brickinventory.jvm.library`);
`ModuleEdges.jvmOnly` does not allow `brickinventory.android.library` for them.

| Module | Package stem | Content |
| --- | --- | --- |
| `core-model` | `ch.brickinventoryapp.model` | Domain types in `model.domain` (amounts as `Money` in ten-thousandths, points in time as `Instant`), `ErrorCode` and sign-in identifiers of the server, pure rules (password length, `otpauthAddress`), `catchUnlessCancelled`, `Outcome` (`model.outcome`), design and brightness (`model.appearance`), `Message` (`model.text`), the interface `AddressRules` (`model.address`), certificate question, code and rpId findings and the interface of the request key `RequestSigner` (`model.trust`), price alert input (`AlarmInput`) and BrickLink addresses (`model.address.BrickLinkUrls`), the time source `Clock` (`model.time`) — pure Kotlin, without Android |
| `core-ui-state` | `ch.brickinventoryapp.uistate` | Interface state without Compose: `Load`, `Operation`, `ErrorClass`, `ScrollMemory`, `ListView`, `ScannerOrigin`, colour and category names; pure Kotlin, knows only `core-model`; data and wire layer do not know it |
| `core-contract` | `ch.brickinventoryapp.contract` | Wire format: requests and responses of the server (API v2) in `ContractSets.kt` etc. (one file per OpenAPI tag; mandatory fields of a response without a default, test builders `test…()` in testFixtures), generated from `Web-App/docs/openapi-v2.json` (`npm run contract` in the folder `Web-App`, never by hand; names, domain types and bodies in `Web-App/scripts/generate/contract-kotlin-mapping.js`), derived values in `Supplements.kt`, under `contract.mapping` the mapping to the domain types in `core-model`; pure Kotlin, knows `core-model`, not the other way round; included only by the data layer (`ModuleEdges.wireMarker`: `core-data-remote`, `core-data`, its area modules, `core-data-sync`, `core-data-share`) |
| `core-resources` | `ch.brickinventoryapp.resources`, `ch.brickinventoryapp.log` | Android foundation below all layers, without Compose: texts (all languages), fonts, images (`ch.brickinventoryapp.resources.R`), `errorCodeText` (which text names an error code of the server), `LocalizedLanguage` and `AppLog`, the only writer to Logcat, only in the debug build (lock on this module's `BuildConfig.DEBUG`); whatever Hilt builds gets the interface `Logger`, a test reads via its own `GatedLogger`; knows only `core-model` |
| `core-network` | `ch.brickinventoryapp.network` | Guard interceptor (`ServerGuard`), network policy, address and image host check (for areas, session and state as `NetworkAddressRules` behind `AddressRules` from `core-model`; only the data layer and the app know `core-network`), request proof with the request key via `RequestSigner` from `core-model`; knows neither Room nor Hilt nor `core-security` |
| `core-security` | `ch.brickinventoryapp.security` | Token vault in the keystore, store key and encrypted stores, TLS trust to the own server (pins), passkey rules, the request key behind `RequestSigner` (`core-model`); knows neither Room nor repositories nor `core-network` (`ModuleEdges.cores`) |
| `core-offline` | `ch.brickinventoryapp.offline` | Room including schema (`core-offline/schemas`, SQLCipher), offline store, outbox and local application of edits, all in domain types; knows neither network nor repositories nor the wire format |
| `core-data-api` | `ch.brickinventoryapp.dataapi` | What the areas see of the data layer: repository interfaces per area (`dataapi.account`, `.catalog`, `.collection`, `.finances`, `.parts`, `.share`), price alerts (`.alarm`), reconciliation and outbox (`.stock`), messages (`.message`, only the interface `MessageChannel`), building instructions (`.instructions`), language choice (`.language`), `AccountView`, `StockReconciliation`, `Baseline`, `MessageChannel`, `LoginStore`, session signals and store (`dataapi.session`: `SessionStore`, `Credentials`, `ServerLogout`, `SessionCleanup`, `GuestShares`, `GuestShareCleanup` …), device stores and trust in the server (`dataapi.device`: `TrustRepository`, `LoginTrust`, `PasskeyOrigin`), `SetCreator`, `InstructionRepository`/`InstructionFiles` and their types, `AppLanguage` (only the choice of language); pure Kotlin without Android, without Retrofit, DataStore, Room and Hilt, and without implementation: states and signals (`MessageQueue`, `PasswordRequiredState`, `SecondFactorState`, `RightsState`, `ExpiredState`) lie in `core-data` (`data.message`, `data.session`), pure rules (`AlarmInput`, `BrickLinkUrls`) in `core-model`; `config/detekt/modules/core-data-api.yml` forbids mutable flows and locks. Exception: `pdfStore` and the naming constants of the building instructions, the naming rule that store and viewer share. Whatever needs a `Context` lies in `core-resources` (`LocalizedLanguage`) and `core-data` (`PartListsProvider.selection`). The areas and `core-state` depend only on this (`ModuleEdges.depthCores` forbids `feature-* → core-data`, `core-security`, `core-network` and `core-offline`, `ModuleEdges.cores` forbids `core-state → core-data` in the main code) |
| `core-data-remote` | `ch.brickinventoryapp.dataremote` | Transport of the data layer: Retrofit and OkHttp including clients (`dataremote.client`, `dataremote.di`; all derive from a base client that `RemoteNetworkModule` holds as `@Singleton @BaseClient`), `safeCall` (turns a Retrofit response into a result), all Retrofit interfaces (`dataremote.api`, generated by `npm run contract`; `core-data-sync` sends through them for every area) and the mappings that more than one area module needs (`dataremote.api.SharedMappings`), token, exchange and sign-out jobs (`dataremote.token`, `dataremote.redemption`), binding of the account to the device (`dataremote.account`: request key, step protection, deleting the account data), device stores and trust (`dataremote.device`). Knows no rule of a repository and no session; what it shows `core-data` and the area modules is public, the rest `internal`. Test helpers (test API, test server, `TestStore`, `TestDevice`, token stores) in `src/testFixtures`, package `dataremote.testing` |
| `core-data` | `ch.brickinventoryapp.data` | Base of the repositories on top of the transport: the rules every repository shares (`data.repository`: fetch helpers, `SendOutcome`; `Outcome` lies in `core-model`), session, signals and clean-up at sign-out (`data.session`), preview and response stores including the image client (`data.cache`, `data.di.NetworkModule`), files, building instructions and PDF (`data.file`, `data.util`, `data.service`), event streams with their client (`data.stream`, `@SseClient`) and messages (`data.message`). Knows no area module; what it shows the area modules is public, the rest `internal`. Its testFixtures (package `data.testing`) pass on those of `core-data-remote` |
| `core-data-collection` | `ch.brickinventoryapp.datacollection`, `ch.brickinventoryapp.dataparts`, `ch.brickinventoryapp.dataaccount` | Repositories of the areas. Stock: sets and trash, wanted list, price alerts, set files, catalogue (`datacollection.catalog`), creating a set via the event stream (`datacollection.stream`), finances: values, price history and vouchers (`datacollection.finances`), plus loose parts, storage locations and minifigures (`dataparts`), bound in `datacollection.di.CollectionModule`, `datacollection.di.FinancesModule` and `dataparts.di.PartsModule`. Account (`dataaccount`): sign-in, devices, settings (`AccountRepositoryImpl`), household (`HouseholdRepositoryImpl`), administration (`ManagementRepositoryImpl`) and the view across chosen accounts (`StoreAccountView`), bound in `dataaccount.di.AccountModule`. Factories without Hilt (`testSetsRepository`, `testAccountRepository` …) in testFixtures, packages `datacollection.testing`, `dataparts.testing`, `dataaccount.testing` |
| `core-data-sync` | `ch.brickinventoryapp.datasync`, `ch.brickinventoryapp.services` | The background work of the data layer. `datasync` sends the outbox: `Reconcile` (order, holding, key age), `ServerSender`, `OutboxWorker` and `WorkManagerPlanner`, plus `StoreStockReconciliation` (messages to the screens), bound in `datasync.di.SyncModule`; pitest mutates here (only `datasync`). `services` holds the remaining Android components outside a screen: CSV import and PDF export in the background as well as the price alert every three hours, all via WorkManager (no foreground services), and the `PartListsProvider`, which hands the parts list to the chosen app (the sign-out in `core-data` withdraws its read permissions via `PartListGrants`). Lies above `core-data` because it works with its reconciliation rules and the Retrofit interfaces from `core-data-remote`; `core-data` does not know it, no area knows it (`ModuleEdges.depthCores`) |
| `core-data-share` | `ch.brickinventoryapp.datashare` | Shares: the guest view of a foreign share (access in `ShareRepositoryImpl`, a separate client per share server in `ShareClients`, derived from the base client of `core-data-remote` (`@BaseClient`) with its own pool and dispatcher for all shares, at most 16 kept; removal of all accesses at sign-out via `GuestShareCleanup` from `core-data-api`, stored accesses in `GuestShareStore`; what the guest screens read is assembled by `SharedContentImpl` from one reader per part of the owner app: `SharedCollectionReader`, `SharedPiecesReader`, `SharedValuesReader`) and the list of own shares (`OwnSharesRepositoryImpl`), bound in `datashare.di.ShareModule`. Lies above `core-data` because it uses the Retrofit interfaces (`ShareApi`, `OwnSharesApi`) and TLS rules from `core-data-remote` and the fetch helpers from `core-data`; `core-data` does not know it, no area knows it (`ModuleEdges.depthCores`) |
| `core-auth` | `ch.brickinventoryapp.auth` | Proof on the device: app lock (`AppLock`), step protection (`StepGuard`, `DevicesStepProtection`, `StepFlow`), keystore keys and key attestation (`KeyBinding`), secret clipboard; without Compose, knows only `core-model` |
| `core-ui` | `ch.brickinventoryapp.ui`, `ch.brickinventoryapp.uiinventory` | Design system (`ui`): theme and building blocks without domain knowledge (cards, rows, search field, dialogs, camera building blocks, screen protection `PrivacyShield`); in addition (`uiinventory`) the domain building blocks of several areas: filter sheet, household and storage location choice, own entries, price chart, value tiles, tiles, rows and sections of the owner views (`gallery`, `parts`, `wanted`, `finances`, `setdetail`), which the guest view of a share shows as well, and the list “Pending changes” including the comparison of a conflict (`outbox`, with its own display types: the app translates those from `core-data-api`); depends only on `core-model`, `core-ui-state`, `core-resources`; does not know `core-auth` (`ModuleEdges.cores`) and holds no keys (detekt `ForbiddenImport` in `config/detekt/modules/core-ui.yml`); knows neither data nor state nor server models |
| `core-state` | `ch.brickinventoryapp.state` | Session (`state.session`: `AppUiState`, account values and the `SessionService`, which follows sign-in, sign-out and settings across the screens), view scope, texts, base of the area ViewModels, AppViewModel, the purchases of an entry (`state.purchases`: `PurchasesViewModel`, `PurchasesActions`, `ManualItemDetailUiState`; sets and parts in `feature-collection` show them, and `ModuleEdges.stateViewModels` says what still keeps them here) and the remaining ViewModels justified in `ModuleEdges.stateViewModels` (`moduleEdgesCheck` compares the list with the sources); reads the trust in the server via `TrustRepository` from `core-data-api` (not from `core-security`), without `core-ui` and without Compose (`ModuleEdges.withoutUi`). Session and purchases were separate modules; they had the same edges as the state and no rule that separated them |
| `core-ui-shell` | `ch.brickinventoryapp.navigation`, `ch.brickinventoryapp.uiauth` | What every area gets from the frame of the app, in Compose above the state: `AreaEnvironment` (NavController, images, snackbar, session, view scope, scroll memory — individual flows and callbacks, no AppViewModel) and the screens for `core-auth`: lock screen and choice of the app lock (`AppLockScreen`, `AppLockChoice`, `LocalAppLock`), the one-time offer of the strict lock (`StrictModeOffer`), `StepLock` and the question without a screen lock, protection of the app overview, warning when copying secrets; depends on `core-model`, `core-ui-state`, `core-resources`, `core-ui`, `core-auth`, `core-state` |
| `feature-login` | `ch.brickinventoryapp.login` | Sign-in, server setup, QR; pin rules via `LoginTrust`, rpId check via `PasskeyOrigin` (both `core-data-api`), without `core-security` |
| `feature-collection` | `ch.brickinventoryapp.collection`, `ch.brickinventoryapp.catalog`, `ch.brickinventoryapp.parts` | The stock: gallery, set detail, wanted list, purchases, comparison, scanner (`collection`); catalogue and catalogue detail (`catalog`); parts, minifigures, own entries, parts lists (`parts`) |
| `feature-finances` | `ch.brickinventoryapp.finances` | Finances, vouchers, PDF viewer |
| `feature-account` | `ch.brickinventoryapp.account`, `ch.brickinventoryapp.management` | Settings, including the management of own shares (`SharesViewModel`) (`account`); monitoring for administrators (`management`) |
| `feature-share` | `ch.brickinventoryapp.share` | Shares: view for guests (online only, read-only) from the building blocks of the owner views; the management for the owner lies in `feature-account` |
| `app` | `ch.brickinventoryapp.app` | Assembles the navigation (every area holds its routes and opens foreign targets via callbacks that only `TargetEnvironment` fulfils), Hilt entry point, activity, CSV import bar, widget |
| `baselineprofile` | `ch.brickinventoryapp.baselineprofile` | Produces the baseline profile of the app and measures start and gallery (macrobenchmarks) on a managed device; not part of the delivered app |

### The data layer by area

`core-data-remote` is the transport (clients, Retrofit, token, device stores), `core-data` the base above it
(rules of the repositories, session, stores); above it lie the repositories of the areas of `core-data-api` in one module
(`core-data-collection`: stock including catalogue, finances and parts, plus the account), next to it `core-data-sync` (outbox and other background work) and
`core-data-share` (shares). None of these modules knows another, and the base knows none
(`ModuleEdges.cores`); whatever two areas share lies in the base, and the transport does not know the base. The app includes the area modules only
for Hilt (`ModuleEdges.implementations`); the areas still see only `core-data-api`
(`ModuleEdges.depthCores`). A test lies in the module of the repository it checks; if it needs a second one,
it builds it via its testFixtures (`testSetsRepository` …), not via the class.

### Why every module stands on its own

A module costs a build script, a lock file (`gradle.lockfile`), a coverage limit
(`build-logic/convention/src/main/kotlin/ch/brickinventoryapp/buildlogic/Coverage.kt`) and a line in
`ModuleEdges.cores`. It only stays where it carries a rule that a neighbour cannot carry. The repositories of account, catalogue,
finances and parts had no such rule and therefore lie in `core-data-collection`.

| Module | Why a module of its own |
| --- | --- |
| `core-model` | The common language of all layers stays pure Kotlin (`ModuleEdges.jvmOnly`), so that its rules can be checked without Android and Robolectric. |
| `core-ui-state` | Interface state that the data layer must never see; in `core-model` every repository would see it, in `core-ui` it would depend on Compose. |
| `core-contract` | Only the data layer knows the generated wire format (`ModuleEdges.wireMarker`); if it lay in `core-model`, areas and state would see server DTOs. |
| `core-resources` | What `core-model` cannot carry as pure Kotlin (`ModuleEdges.jvmOnly`) and must stay without Compose below the state (`ModuleEdges.withoutUi`): Android resources and the Logcat lock on `BuildConfig.DEBUG`. Both are read by workers, vault and data layer; formerly two modules with around 80 lines of Kotlin together. |
| `core-network` | Network policy and guard lie next to the vault without knowing it (`ModuleEdges.cores`), and are a pitest target of their own. |
| `core-security` | Vault, pins and keys are the target with the strictest mutation threshold; only `app/di` includes it. |
| `core-offline` | Room and SQLCipher including the schema history; neither network nor wire format may reach in, and pitest mutates here. |
| `core-data-api` | The only view of the areas on the data layer, pure Kotlin without implementation (`ModuleEdges.depthCores`). |
| `core-data-remote` | Clients, Retrofit interfaces and token know no rule of a repository: a change to fetch helpers, session or stores does not rebuild the transport, and the generator of the interfaces writes into a module without hand-written repository code; pitest mutates `safeCall`. |
| `core-data` | Base of all repositories (rules, session, stores) above the transport; whatever two areas share lies here, and pitest mutates `data.repository` and `data.session`. |
| `core-data-collection` | The repositories of the areas above the base: only the app binds them (`ModuleEdges.implementations`), no area sees them (`ModuleEdges.depthCores`), and all read the same interfaces from `core-data-remote`. Stock and account were two modules with the same edges except for `core-resources`; the account's tests already wrote sets into the same store. |
| `core-data-sync` | Background work with its own entry point (outbox, WorkManager work, the ContentProvider of the parts list): it sends and reads for every area and therefore lies above all of them, no area starts it directly, and the base stays free of manifest components; pitest mutates the outbox. Formerly two modules with the same edges except for `core-resources`, both via WorkManager and Hilt workers, both included only by the app. |
| `core-data-share` | Guest accesses with one client per foreign server; they need `core-security`, which `core-data-collection` does not know; therefore not merged with it. |
| `core-auth` | Proof on the device without Compose (`ModuleEdges.withoutUi`), so that state and workers can use it; a pitest target of its own. |
| `core-ui` | Design system and domain building blocks that several areas and the guest view show: only presentation, without data, state and keys (`ModuleEdges.cores`, `config/detekt/modules/core-ui.yml`). Formerly two modules with the same edges; almost every area included both, so a change to one rebuilt the same areas as a change to the other. |
| `core-state` | Session and shared ViewModels without Compose (`ModuleEdges.withoutUi`, `ModuleEdges.stateViewModels`). |
| `core-ui-shell` | Compose above state and device proof that every area includes: `core-state` and `core-auth` stay without Compose (`ModuleEdges.withoutUi`), `core-ui` knows neither `core-auth` nor the state and holds no keys. Formerly two modules (`AreaEnvironment` alone, around 40 lines, and the lock screens, around 220) that the same areas included for the same reason. |
| `feature-*` | One area per module; none knows another (`ModuleEdges.violations`), and a change rebuilds only it. Catalogue and parts lie in `feature-collection`: at almost every step they open targets of the gallery (set, wanted list, purchases, scanner), share the purchases with it and often changed together with it; their data already lies together in `core-data-collection`. Monitoring lies in `feature-account`: it shares the device switches and the step lock with the settings. Login, finances (own lock for vouchers, PDF viewer) and the guest view stay areas of their own. |
| `app` | Assembles the areas and holds the Hilt graph; only here do implementations and areas meet. |
| `baselineprofile` | Macrobenchmarks and baseline profile; runs only on a device and is not delivered. |

Every module has its own package stem: package = stem + previous
sub-path (`ui.screens` in `feature-collection` is called
`ch.brickinventoryapp.collection.ui.screens`); `core-ui` and `core-data` already begin
with their stem (`ch.brickinventoryapp.ui.*`, `ch.brickinventoryapp.data.*`); the other modules of the
data layer have their own stems (`core-data-collection` → `ch.brickinventoryapp.datacollection`, `core-data-remote` →
`ch.brickinventoryapp.dataremote`).
A module that has absorbed an earlier one keeps its stem next to its own (`ModuleEdges.mergedStems`, for example
`ch.brickinventoryapp.log` in `core-resources`): renaming would change every import without gaining a boundary.
The tests of a module lie directly in the stem. The module can thus be read from an import,
and no package is spread over two modules (`moduleEdgesCheck` checks the folder, detekt `InvalidPackageDeclaration` the package of every file). The R classes follow the `namespace` of the module
(ch.brickinventoryapp.core.ui.R for `core-ui`, `ch.brickinventoryapp.resources.R`); the
app's stays `ch.brickinventoryapp.R`. What one module shows another is
public, the rest `internal`. The library conventions switch on explicit API mode for this
(`build-logic`, `explicitApi()`): every public declaration carries `public` and a
return type; test helpers in `src/testFixtures` are exempt.

A test lies in the module of the code it executes: screens and building blocks of an area in its
`src/test`, including reference images under `src/test/screenshots` (photo studio, sample images and image requests
from the testFixtures of `core-ui`, sample world from those of `core-state`). What stays in `app/src/test` is what
the wiring of the app needs: navigation across all areas, `TestApp`, activity, lock, widget and
tests that check screens of several areas side by side.
