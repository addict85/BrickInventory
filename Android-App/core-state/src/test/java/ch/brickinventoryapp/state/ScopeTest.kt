package ch.brickinventoryapp.state

import ch.brickinventoryapp.datacollection.account.testing.testHouseholdRepository
import ch.brickinventoryapp.datacollection.parts.testing.testPartsRepository
import ch.brickinventoryapp.dataremote.testing.TestApi
import ch.brickinventoryapp.model.data.ScopeFilter
import ch.brickinventoryapp.model.domain.AccountSelection
import ch.brickinventoryapp.state.ui.FilterStore
import ch.brickinventoryapp.state.ui.Scope
import ch.brickinventoryapp.state.ui.ScopeService
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.io.File

/**
 * The scope service — account filter, storage filter, household accounts — run
 * against an in-memory store and a test server.
 *
 * Counter-checks (measured 28.10.2026, kotlinc against Scope.kt):
 *   A  in loadMembers() the fallback to ALL removed → red “a filter on an account that no longer belongs falls back to all”
 *   B  in loadFilter() taking over the storage filters removed → red “the remembered filters come from the store”
 *   C  in loginBegins() `store.forgetAll()` removed → red “a sign-in starts with all accounts”
 *   D  `choosing.withLock` struck in ScopeService.setAccount → red “two quick choices end on the later one, shown and
 *      stored” (shown "7", stored "8")
 *   E  in loadMembers() a household of one kept its filters → red “when the last other account leaves, its filter goes too”
 */
class ScopeTest {

    /** In-memory store that records what's written. */
    private class Store : FilterStore {
        val accounts = mutableMapOf<String, String>()
        val storage = mutableMapOf<String, String>()

        /** The first write is stored at once but returns late, like a DataStore commit that waits for the disk. */
        var slowFirst = false
        override suspend fun account(view: ScopeFilter.View) = accounts[view.key] ?: ScopeFilter.ALL
        override suspend fun storage(view: ScopeFilter.View) = storage[view.key] ?: ""
        override suspend fun setAccount(view: ScopeFilter.View, value: String) {
            accounts[view.key] = value
            if (slowFirst) {
                slowFirst = false
                delay(100)
            }
        }
        override suspend fun applyStorage(view: ScopeFilter.View, value: String) { storage[view.key] = value }
        override suspend fun forgetAll() {
            accounts.clear()
            storage.clear()
        }
    }

    private lateinit var server: MockWebServer
    private lateinit var cacheDir: File
    private lateinit var store: Store
    private lateinit var glance: Scope

    @Before
    fun setUp() {
        server = MockWebServer().apply { start() }
        cacheDir = File(System.getProperty("java.io.tmpdir"), "bim-blick-${System.nanoTime()}").apply { mkdirs() }
        val api = TestApi.forTarget(server)
        store = Store()
        glance = ScopeService(store, testHouseholdRepository(api), testPartsRepository(api))
    }

    @After
    fun tearDown() {
        server.shutdown()
        cacheDir.deleteRecursively()
    }

    @Test(timeout = 5000)
    fun `the remembered filters come from the store`() = runTest {
        store.accounts["gallery"] = "own"
        store.storage["parts"] = "Kiste 3"
        glance.loadFilter()
        assertEquals(AccountSelection.Own, glance.accountFor(ScopeFilter.View.GALLERY))
        assertNull("“all” does not travel along as a parameter", glance.accountFor(ScopeFilter.View.PARTS))
        assertEquals("Kiste 3", glance.storageFor(ScopeFilter.View.PARTS))
    }

    @OptIn(ExperimentalCoroutinesApi::class)
    @Test
    fun `two quick choices end on the later one, shown and stored`() = runTest {
        store.slowFirst = true
        launch { glance.setAccount(ScopeFilter.View.GALLERY, "7") }
        launch { glance.setAccount(ScopeFilter.View.GALLERY, "8") }
        advanceUntilIdle()
        assertEquals("8" to AccountSelection.Account(8), store.accounts["gallery"] to glance.accountFor(ScopeFilter.View.GALLERY))
    }

    @Test
    fun `a set filter is remembered and applies immediately`() = runTest {
        glance.setAccount(ScopeFilter.View.FINANCE, "7")
        assertEquals("7", store.accounts["finance"])
        assertEquals(AccountSelection.Account(7), glance.accountFor(ScopeFilter.View.FINANCE))
    }

    @Test
    fun `a filter on an account that no longer belongs falls back to all`() = runTest {
        glance.setAccount(ScopeFilter.View.GALLERY, "9")
        glance.setAccount(ScopeFilter.View.PARTS, "7")
        server.enqueue(
            TestApi.response(
                """{"success":true,"members":[
            {"id":1,"username":"brickfan","is_self":true},{"id":7,"username":"kind"}]}"""
            )
        )
        glance.loadMembers()
        assertEquals(2, glance.accounts.value.householdMembers.size)
        assertNull("account 9 no longer exists", glance.accountFor(ScopeFilter.View.GALLERY))
        assertEquals(AccountSelection.Account(7), glance.accountFor(ScopeFilter.View.PARTS))
    }

    @Test
    fun `when the last other account leaves, its filter goes too`() = runTest {
        glance.setAccount(ScopeFilter.View.GALLERY, "7")
        server.enqueue(TestApi.response("""{"success":true,"members":[{"id":1,"username":"brickfan","is_self":true}]}"""))
        glance.loadMembers()
        assertNull("a household of one shows no account filter to take back", glance.accountFor(ScopeFilter.View.GALLERY))
    }

    @Test
    fun `a sign-in starts with all accounts`() = runTest {
        glance.setAccount(ScopeFilter.View.GALLERY, "own")
        glance.applyStorage(ScopeFilter.View.GALLERY, "Regal")
        glance.loginBegins()
        assertTrue(store.accounts.isEmpty() && store.storage.isEmpty())
        assertNull(glance.accountFor(ScopeFilter.View.GALLERY))
        assertNull(glance.storageFor(ScopeFilter.View.GALLERY))
    }
}
