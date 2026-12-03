package ch.brickinventoryapp.account

import ch.brickinventoryapp.account.ui.viewmodel.TrashViewModel
import ch.brickinventoryapp.data.testing.PathServer
import ch.brickinventoryapp.data.testing.testTrashRepository
import ch.brickinventoryapp.data.testing.text
import ch.brickinventoryapp.model.domain.ItemKind
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.testing.TestServices
import ch.brickinventoryapp.state.testing.shown
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * The trash on Android: the list the server keeps, and the way back, against a PathServer.
 *
 * Counter-checks (patches trash-*, each red on its own):
 *   trash-part-kind-unknown        "teil" missing from TRASH_KINDS → red "the list shows …"
 *   trash-restore-keeps-stock      stock.stock() removed after a restore → red "a restore removes …"
 *   trash-restore-keeps-row        the entry stays on the list after a restore → red "a restore removes …"
 * Counter-checks for deleting for good (run locally, not security-relevant, so no patch):
 *   deleteFinally() without dropping the row → red "deleting for good removes the row …"
 *   empty() without load() afterwards → red "emptying sends one delete and reloads …"
 *   a failed delete still drops the row (filterNot moved before the when) → red "a failed delete keeps …"
 *   deleteOwnInventory() without stock.stock() → red "everything own goes to the trash …" (no fetch)
 */
@OptIn(ExperimentalCoroutinesApi::class)
class TrashViewModelTest {

    private lateinit var paths: PathServer
    private lateinit var t: TestServices

    private fun vm() = t.track(TrashViewModel(testTrashRepository(t.api), t.sync, t.messages)).shown { it.state }

    @Before
    fun setUp() {
        Dispatchers.setMain(UnconfinedTestDispatcher())
        paths = PathServer(
            "/api/v2/trash/5" to """{"success":true}""",
            "/api/v2/trash/7/restore" to """{"success":true,"type":"teil","number":"3001","user_id":1}""",
            "/api/v2/trash" to """{"success":true,"entries":[
                {"id":5,"type":"set","number":"75192-1","color_id":null,"label":"Millennium Falcon","count":1,
                 "user_id":1,"deleted_at":"2026-11-20T10:00:00Z","purge_at":"2026-12-20T10:00:00Z"},
                {"id":7,"type":"teil","number":"3001","color_id":5,"label":"Brick 2 x 4","count":12,
                 "user_id":1,"deleted_at":"2026-11-21T10:00:00Z","purge_at":"2026-12-21T10:00:00Z"}]}""",
        )
        t = TestServices(paths.onTick(), io = Dispatchers.Main)
    }

    @After
    fun tearDown() {
        t.cleanUp()
        Dispatchers.resetMain()
        paths.server.shutdown()
    }

    @Test
    fun `the list shows what the server keeps, with its kind`() {
        val vm = vm()
        val entries = vm.state.value.entries
        assertEquals(listOf(5, 7), entries.map { it.id })
        assertEquals(listOf(ItemKind.SET, ItemKind.PART), entries.map { it.kind })
        assertEquals(12, entries[1].count)
    }

    @Test
    fun `a restore removes the row, says so and fetches the stock`() {
        val vm = vm()
        vm.restore(7)
        assertTrue("restore sent", paths.requestsTo("POST /api/v2/trash/7/restore").isNotEmpty())
        assertEquals(listOf(5), vm.state.value.entries.map { it.id })
        assertEquals("t${R.string.trash_restored}", t.messages.text)
        // The part is back on the server; without fetching, the app showed it only after the next pull.
        assertTrue("stock fetched", paths.requestsTo("GET /api/v2/parts?").isNotEmpty())
    }

    @Test
    fun `deleting for good removes the row, says so and leaves the stock alone`() {
        val vm = vm()
        vm.deleteFinally(5)
        assertEquals(1, paths.requestsTo("DELETE /api/v2/trash/5").size)
        assertEquals(listOf(7), vm.state.value.entries.map { it.id })
        assertEquals("t${R.string.trash_deleted}", t.messages.text)
        assertTrue("nothing came back into the stock", paths.requestsTo("GET /api/v2/parts?").isEmpty())
    }

    @Test
    fun `a failed delete keeps the row and shows the error`() {
        paths.codes["/api/v2/trash/5"] = 500
        val vm = vm()
        vm.deleteFinally(5)
        assertEquals(listOf(5, 7), vm.state.value.entries.map { it.id })
        assertFalse(vm.state.value.busy)
    }

    @Test
    fun `emptying sends one delete and reloads the list from the server`() {
        paths.priority = { method, path ->
            if (method == "DELETE" && path == "/api/v2/trash") 200 to """{"success":true,"removed":2}""" else null
        }
        val vm = vm()
        paths.responses["/api/v2/trash"] = """{"success":true,"entries":[]}"""
        vm.empty()
        assertEquals(1, paths.requestsTo("DELETE /api/v2/trash").size)
        assertEquals(emptyList<Int>(), vm.state.value.entries.map { it.id })
        assertEquals("t${R.string.trash_cleared}", t.messages.text)
        assertFalse(vm.state.value.busy)
    }

    @Test
    fun `everything own goes to the trash in one request, the count is said and the stock fetched`() {
        paths.responses["/api/v2/inventory"] = """{"success":true,"sets":3,"parts":1,"minifigs":0,"trash":[11,12,13,14]}"""
        val vm = vm()
        vm.deleteOwnInventory()
        assertEquals(1, paths.requestsTo("DELETE /api/v2/inventory").size)
        assertEquals("m${R.plurals.data_deleted}:4", t.messages.text)
        assertTrue("stock fetched", paths.requestsTo("GET /api/v2/sets?").isNotEmpty())
        assertFalse(vm.state.value.busy)
    }
}
