@file:Suppress("FunctionNaming")

package ch.brickinventoryapp.data.testing

import android.content.Context
import ch.brickinventoryapp.data.account.AccountRepositoryImpl
import ch.brickinventoryapp.data.account.HouseholdRepositoryImpl
import ch.brickinventoryapp.data.account.ManagementRepositoryImpl
import ch.brickinventoryapp.data.account.SignInBinding
import ch.brickinventoryapp.data.account.StoreAccountView
import ch.brickinventoryapp.data.api.AccountApi
import ch.brickinventoryapp.data.api.CatalogApi
import ch.brickinventoryapp.data.api.FinancesApi
import ch.brickinventoryapp.data.api.HouseholdApi
import ch.brickinventoryapp.data.api.ManagementApi
import ch.brickinventoryapp.data.api.MinifigsApi
import ch.brickinventoryapp.data.api.OwnSharesApi
import ch.brickinventoryapp.data.api.PartsApi
import ch.brickinventoryapp.data.api.SetsApi
import ch.brickinventoryapp.data.api.VouchersApi
import ch.brickinventoryapp.data.catalog.CatalogRepositoryImpl
import ch.brickinventoryapp.data.catalog.SetCatalogRepositoryImpl
import ch.brickinventoryapp.data.collection.AlarmRepositoryImpl
import ch.brickinventoryapp.data.collection.SetFilesRepositoryImpl
import ch.brickinventoryapp.data.collection.SetsRepositoryImpl
import ch.brickinventoryapp.data.collection.WantedRepositoryImpl
import ch.brickinventoryapp.data.device.NetworkState
import ch.brickinventoryapp.data.device.NetworkState.RetryPolicy
import ch.brickinventoryapp.data.device.SecurityLoginTrust
import ch.brickinventoryapp.data.device.SecurityPasskeyOrigin
import ch.brickinventoryapp.data.device.ServerTrustRepository
import ch.brickinventoryapp.data.finances.FinancesRepositoryImpl
import ch.brickinventoryapp.data.finances.VouchersRepositoryImpl
import ch.brickinventoryapp.data.local.StoreStockReconciliation
import ch.brickinventoryapp.data.parts.MinifigsRepositoryImpl
import ch.brickinventoryapp.data.parts.PartsRepositoryImpl
import ch.brickinventoryapp.data.service.PdfJobStream
import ch.brickinventoryapp.data.share.OwnSharesRepositoryImpl
import ch.brickinventoryapp.data.util.PartListVault
import ch.brickinventoryapp.dataapi.account.AccountRepository
import ch.brickinventoryapp.dataapi.account.AccountView
import ch.brickinventoryapp.dataapi.account.HouseholdRepository
import ch.brickinventoryapp.dataapi.account.ManagementRepository
import ch.brickinventoryapp.dataapi.catalog.CatalogRepository
import ch.brickinventoryapp.dataapi.catalog.SetCatalogRepository
import ch.brickinventoryapp.dataapi.collection.AlarmRepository
import ch.brickinventoryapp.dataapi.collection.SetFilesRepository
import ch.brickinventoryapp.dataapi.collection.SetsRepository
import ch.brickinventoryapp.dataapi.collection.WantedRepository
import ch.brickinventoryapp.dataapi.device.LoginTrust
import ch.brickinventoryapp.dataapi.device.PasskeyOrigin
import ch.brickinventoryapp.dataapi.device.TrustRepository
import ch.brickinventoryapp.dataapi.finances.FinancesRepository
import ch.brickinventoryapp.dataapi.finances.VouchersRepository
import ch.brickinventoryapp.dataapi.parts.MinifigsRepository
import ch.brickinventoryapp.dataapi.parts.PartsRepository
import ch.brickinventoryapp.dataapi.share.OwnSharesRepository
import ch.brickinventoryapp.dataapi.stock.StockReconciliation
import ch.brickinventoryapp.model.json.BrickJson
import ch.brickinventoryapp.offline.OfflineStore
import ch.brickinventoryapp.offline.Outbox
import ch.brickinventoryapp.offline.OutboxPlanner
import ch.brickinventoryapp.offline.testing.OutboxStorage
import ch.brickinventoryapp.offline.testing.StorageInventory
import ch.brickinventoryapp.offline.testing.testOfflineStore
import ch.brickinventoryapp.resources.LocalizedLanguage
import ch.brickinventoryapp.security.CertificateQuestion
import ch.brickinventoryapp.security.StoreCipher
import ch.brickinventoryapp.security.SystemRoots
import ch.brickinventoryapp.security.TrustCipher
import ch.brickinventoryapp.security.TrustStore
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import okhttp3.OkHttpClient

// Test defaults don't belong in the @Inject constructors: there, whoever builds without Hilt
// would silently get a transient store. The factories are named like the interfaces; whoever
// needs a store gets their own in memory with no argument given.

/** Lists and outbox in memory, with a fixed scope; the test keeps [outbox] to check on it. */
fun TestStore(area: String? = "test", outbox: Outbox = OutboxStorage(), planner: OutboxPlanner = OutboxPlanner {}) =
    testOfflineStore(StorageInventory(), outbox, { area }, planner)

fun testSetsRepository(api: SetsApi, store: OfflineStore = TestStore()): SetsRepository =
    SetsRepositoryImpl(api, store, RetryPolicy.ONCE)

fun testTrashRepository(api: SetsApi): SetsRepository.Trash = SetsRepositoryImpl(api, TestStore(), RetryPolicy.ONCE)

fun testWantedRepository(api: SetsApi, store: OfflineStore = TestStore()): WantedRepository =
    WantedRepositoryImpl(api, store, RetryPolicy.ONCE)

fun testAlarmRepository(api: SetsApi, store: OfflineStore = TestStore()): AlarmRepository =
    AlarmRepositoryImpl(api, store, RetryPolicy.ONCE)

fun testSetCatalogRepository(api: SetsApi): SetCatalogRepository =
    SetCatalogRepositoryImpl(api)

fun testSetFilesRepository(api: SetsApi): SetFilesRepository =
    SetFilesRepositoryImpl(api)

fun testPartsRepository(api: PartsApi, store: OfflineStore = TestStore()): PartsRepository =
    PartsRepositoryImpl(api, store, RetryPolicy.ONCE, BrickJson)

fun testMinifigsRepository(api: MinifigsApi, store: OfflineStore = TestStore()): MinifigsRepository =
    MinifigsRepositoryImpl(api, store, RetryPolicy.ONCE, BrickJson)

fun testVouchersRepository(api: VouchersApi, store: OfflineStore = TestStore()): VouchersRepository =
    VouchersRepositoryImpl(api, store, RetryPolicy.ONCE, BrickJson)

fun testAccountRepository(api: AccountApi): AccountRepository = AccountRepositoryImpl(api, BrickJson, SignInBinding.NONE)

fun testFinancesRepository(api: FinancesApi, store: OfflineStore = TestStore()): FinancesRepository = FinancesRepositoryImpl(api, store)

fun testHouseholdRepository(api: HouseholdApi, store: OfflineStore = TestStore()): HouseholdRepository =
    HouseholdRepositoryImpl(api, store)

fun testManagementRepository(api: ManagementApi, io: CoroutineDispatcher = Dispatchers.IO): ManagementRepository =
    ManagementRepositoryImpl(api, io)

fun testOwnSharesRepository(api: OwnSharesApi): OwnSharesRepository = OwnSharesRepositoryImpl(api)

fun testCatalogRepository(api: CatalogApi, store: OfflineStore = TestStore()): CatalogRepository =
    CatalogRepositoryImpl(api, store, RetryPolicy.ONCE)

/** The view over chosen accounts; with the same [store] as the repositories, so writing asks it again. */
fun testAccountView(api: BrickApiService, store: OfflineStore = TestStore()): AccountView =
    StoreAccountView(api, api, api, store, RetryPolicy.ONCE)

/** Sets, parts and figures on one shared [store]. */
fun testStockReconciliation(api: BrickApiService, store: OfflineStore): StockReconciliation =
    StoreStockReconciliation(
        SetsRepositoryImpl(api, store, RetryPolicy.ONCE),
        WantedRepositoryImpl(api, store, RetryPolicy.ONCE),
        PartsRepositoryImpl(api, store, RetryPolicy.ONCE, BrickJson),
        MinifigsRepositoryImpl(api, store, RetryPolicy.ONCE, BrickJson),
        store
    )

/** The device store's trust cipher with a fixed key: Robolectric has no Keystore. */
fun testTrustCipher(key: Byte = 7): TrustCipher = TrustCipher { ByteArray(32) { key } }

/** The PDF job's event stream over [client]; the stream asks the placeholder address, the client redirects it. */
fun testPdfJobStream(client: OkHttpClient): PdfJobStream = PdfJobStream(client, BrickJson)

/** The parts-list vault with a fixed key: Robolectric has no Keystore. */
fun testPartListVault(key: Byte = 7): PartListVault = PartListVault(StoreCipher { ByteArray(32) { key } })

/** A network situation the test sets; the device measures it via the ConnectivityManager. */
fun testNetworkState(kind: () -> NetworkState.Kind): NetworkState = NetworkState(kind)

/** The trust decisions over [store] and [question], as Hilt binds them. */
fun testTrustRepository(store: TrustStore, question: CertificateQuestion = CertificateQuestion()): TrustRepository =
    ServerTrustRepository(store, question)

/** The real rpId rule: tests check that a foreign server's options are refused. */
fun testPasskeyOrigin(): PasskeyOrigin = SecurityPasskeyOrigin()

/** The sign-in's pin rules over [question], with [systemRoots] standing in for the device's CA store. */
fun testLoginTrust(question: CertificateQuestion = CertificateQuestion(), systemRoots: SystemRoots = SystemRoots { false }): LoginTrust =
    SecurityLoginTrust(question, systemRoots)

/** The app language as tests see it: no AppCompat locale switch, texts from the context as given. */
object TestAppLanguage : ch.brickinventoryapp.dataapi.language.AppLanguage, LocalizedLanguage {
    override fun applyLanguage(languageCode: String) = Unit
    override fun localizedContext(base: Context): Context = base
}

/** The chart period in memory instead of the device's mirror file; [stored] is what a new ViewModel reads. */
class InMemoryChartPeriod(var stored: String? = null) : ch.brickinventoryapp.dataapi.device.ChartPeriodStore {
    override fun chartPeriod(): String? = stored
    override fun rememberChartPeriod(period: String) { stored = period }
}
