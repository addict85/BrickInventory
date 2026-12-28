package ch.brickinventoryapp.state.testing

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import ch.brickinventoryapp.data.message.MessageQueue
import ch.brickinventoryapp.dataapi.account.AccountView
import ch.brickinventoryapp.dataapi.account.HouseholdRepository
import ch.brickinventoryapp.dataapi.catalog.CatalogRepository
import ch.brickinventoryapp.dataapi.catalog.SetCatalogRepository
import ch.brickinventoryapp.dataapi.collection.AlertRepository
import ch.brickinventoryapp.dataapi.collection.MissingPartsRepository
import ch.brickinventoryapp.dataapi.collection.SetFilesRepository
import ch.brickinventoryapp.dataapi.collection.SetsRepository
import ch.brickinventoryapp.dataapi.collection.WantedRepository
import ch.brickinventoryapp.dataapi.finances.FinancesRepository
import ch.brickinventoryapp.dataapi.finances.VouchersRepository
import ch.brickinventoryapp.dataapi.parts.MinifigsRepository
import ch.brickinventoryapp.dataapi.parts.PartsRepository
import ch.brickinventoryapp.dataapi.stock.StockReconciliation
import ch.brickinventoryapp.datacollection.account.testing.testAccountView
import ch.brickinventoryapp.datacollection.account.testing.testHouseholdRepository
import ch.brickinventoryapp.datacollection.parts.testing.testMinifigsRepository
import ch.brickinventoryapp.datacollection.parts.testing.testPartsRepository
import ch.brickinventoryapp.datacollection.testing.testAlertRepository
import ch.brickinventoryapp.datacollection.testing.testCatalogRepository
import ch.brickinventoryapp.datacollection.testing.testFinancesRepository
import ch.brickinventoryapp.datacollection.testing.testMissingPartsRepository
import ch.brickinventoryapp.datacollection.testing.testSetCatalogRepository
import ch.brickinventoryapp.datacollection.testing.testSetFilesRepository
import ch.brickinventoryapp.datacollection.testing.testSetsRepository
import ch.brickinventoryapp.datacollection.testing.testVouchersRepository
import ch.brickinventoryapp.datacollection.testing.testWantedRepository
import ch.brickinventoryapp.dataremote.testing.BrickApiService
import ch.brickinventoryapp.dataremote.testing.FakeApi
import ch.brickinventoryapp.dataremote.testing.PathServer
import ch.brickinventoryapp.dataremote.testing.TestApi
import ch.brickinventoryapp.dataremote.testing.TestStore
import ch.brickinventoryapp.datasync.testing.testStockReconciliation
import ch.brickinventoryapp.model.data.ScopeFilter
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.state.ui.FilterStore
import ch.brickinventoryapp.state.ui.ScopeService
import ch.brickinventoryapp.state.ui.viewmodel.AppMessages
import ch.brickinventoryapp.state.ui.viewmodel.AreaContext
import ch.brickinventoryapp.state.ui.viewmodel.AreaFilter
import ch.brickinventoryapp.state.ui.viewmodel.FilterChoice
import ch.brickinventoryapp.state.ui.viewmodel.PendingDeletions
import ch.brickinventoryapp.state.ui.viewmodel.Texts
import ch.brickinventoryapp.state.ui.viewmodel.Writes
import ch.brickinventoryapp.uistate.ScrollMemory
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.launch
import okhttp3.mockwebserver.MockWebServer

/** Returns the resource number — the test checks WHICH text arrived. */
object NumbersTexts : Texts {
    override fun text(id: Int, vararg args: Any?) = "t$id"
    override fun quantity(id: Int, count: Int, vararg args: Any?) = "m$id:$count"
    override fun message(error: Outcome.Failure) = "fehler"
    override fun loggedIn() = true
}

/** In-memory filter store. */
class StorageStore : FilterStore {
    val accounts = mutableMapOf<String, String>()
    val storage = mutableMapOf<String, String>()
    override suspend fun account(view: ScopeFilter.View) = accounts[view.key] ?: ScopeFilter.ALL
    override suspend fun storage(view: ScopeFilter.View) = storage[view.key] ?: ""
    override suspend fun setAccount(view: ScopeFilter.View, value: String) { accounts[view.key] = value }
    override suspend fun applyStorage(view: ScopeFilter.View, value: String) { storage[view.key] = value }
    override suspend fun forgetAll() {
        accounts.clear()
        storage.clear()
    }
}

/**
 * The scope ViewModels' shared services, against a test server or
 * a [FakeApi]. With [io] = test dispatcher, the store too runs in virtual time.
 */
class TestServices(val api: BrickApiService, texts: Texts = NumbersTexts, val io: CoroutineDispatcher = Dispatchers.IO) {

    constructor(server: MockWebServer, texts: Texts = NumbersTexts) : this(TestApi.forTarget(server), texts)

    val session = testSession()

    /** What the device remembers: write to it and call [ScopeService.loadFilter] for an app start with filters set. */
    val filterStore = StorageStore()
    val viewport = ScopeService(filterStore, testHouseholdRepository(api), testPartsRepository(api))
    val messages = MessageQueue()

    /** One store for all of this test's repositories: what one writes, the others' lists see. */
    val store = TestStore()
    val accountView: AccountView = testAccountView(api, store)
    val sync: StockReconciliation = testStockReconciliation(api, store)

    /** The same instance, where a ViewModel only reads when the inventory changed. */
    val changes: StockReconciliation get() = sync
    fun sets(): SetsRepository = testSetsRepository(api, store)
    fun household(): HouseholdRepository = testHouseholdRepository(api, store)
    fun wantedList(): WantedRepository = testWantedRepository(api, store)
    fun alerts(): AlertRepository = testAlertRepository(api, store)

    /** One, like the app's singleton: the set detail sees what the build list is saving. */
    val missingParts: MissingPartsRepository = testMissingPartsRepository(api, store)
    fun setCatalog(): SetCatalogRepository = testSetCatalogRepository(api)
    fun setFiles(): SetFilesRepository = testSetFilesRepository(api)
    fun parts(): PartsRepository = testPartsRepository(api, store)
    fun figures(): MinifigsRepository = testMinifigsRepository(api, store)
    fun finances(): FinancesRepository = testFinancesRepository(api, store)
    fun vouchers(): VouchersRepository = testVouchersRepository(api, store)
    fun catalog(): CatalogRepository = testCatalogRepository(api, store)

    /** As on the device: signing out empties the store (SessionCleanup), the screens read only that. */
    fun signOut() {
        kotlinx.coroutines.runBlocking { store.empty() }
        session.loggedOut()
    }
    val scrollMemory = ScrollMemory()
    val hints = AppMessages(messages, texts)

    /**
     * Setting a filter runs, like in the app, outside the ViewModel; [cleanUp] ends it.
     * Only on the first filter: tests create TestServices before setMain().
     */
    private val filterAreaLazy = lazy {
        kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.SupervisorJob() + kotlinx.coroutines.Dispatchers.Main.immediate)
    }
    private val filterArea by filterAreaLazy
    fun filter(): FilterChoice = AreaFilter(viewport, filterArea)

    /** Like the filter outside the ViewModel, so a test that ends one sees its writes go on. */
    fun writes(): Writes = Writes(filterArea, Dispatchers.Main, session)

    /** One per test like the app's singleton: the tab and the detail of a test share their delete marks. */
    val deletions = PendingDeletions(session)

    /**
     * Session, filter and notifications as an area ViewModel takes them. Sorting runs on Main: the test's
     * main dispatcher controls it, and flowOn on the collector's own dispatcher adds no hop.
     */
    fun area(): AreaContext = AreaContext(session, filter(), hints, Dispatchers.Main, deletions, writes())

    private val created = mutableListOf<androidx.lifecycle.ViewModel>()

    /** Remembers the ViewModel, so [cleanUp] can end its coroutines. */
    fun <T : androidx.lifecycle.ViewModel> track(vm: T): T = vm.also { created += it }

    /**
     * Call before Dispatchers.resetMain(): the collectors on sign-out and the
     * store otherwise keep running and hit a missing Main.
     */
    fun cleanUp() {
        val jobs = created.mapNotNull { it.viewModelScope.coroutineContext[kotlinx.coroutines.Job] } +
            listOfNotNull(filterAreaLazy.takeIf { it.isInitialized() }?.value?.coroutineContext?.get(kotlinx.coroutines.Job))
        created.forEach { it.viewModelScope.cancel() }
        if (filterAreaLazy.isInitialized()) filterArea.cancel()
        // Cancelling alone isn't enough: a response already in flight
        // only ends its coroutine afterwards on Main. If it arrives after resetMain(),
        // it throws in whichever foreign test happens to be running.
        kotlinx.coroutines.runBlocking {
            kotlinx.coroutines.withTimeoutOrNull(5_000) { jobs.forEach { it.join() } }
        }
        PathServer.of(api)?.checkReadIn()
    }
}

/**
 * A new process gets its own server with the same responses and
 * its own services. Fetches the old ViewModel still has in flight thus don't
 * end up in the new one's [requests] — otherwise arrival order would decide.
 */
fun <T> PathServer.newProcess(io: CoroutineDispatcher? = null, block: (PathServer, TestServices) -> T): T {
    val paths = PathServer(*responses.toList().toTypedArray())
    val t = if (io == null) TestServices(paths.server) else TestServices(paths.onTick(), io = io)
    try { return block(paths, t) } finally {
        t.cleanUp()
        paths.server.shutdown()
    }
}

/**
 * Observe [state] as the screen does, for as long as the ViewModel lives: the screens' states are
 * shared WhileSubscribed and only load and follow the store while someone collects them.
 */
fun <T : ViewModel> T.shown(state: (T) -> Flow<*>): T =
    also { vm -> vm.viewModelScope.launch { state(vm).collect {} } }
