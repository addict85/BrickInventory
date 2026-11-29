package ch.brickinventoryapp.account

import ch.brickinventoryapp.account.ui.viewmodel.TrashViewModel
import ch.brickinventoryapp.data.testing.PathServer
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
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * The trash on Android: the list the server keeps, and the way back, against a PathServer.
 *
 * Counter-checks (counter-checks/trash-*.patch, each red on its own):
 *   trash-part-kind-unknown        "teil" missing from TRASH_KINDS → red "the list shows …"
 *   trash-restore-keeps-stock      stock.stock() removed after a restore → red "a restore removes …"
 *   trash-restore-keeps-row        the entry stays on the list after a restore → red "a restore removes …"
 */
@OptIn(ExperimentalCoroutinesApi::class)
class TrashViewModelTest {

    private lateinit var paths: PathServer
    private lateinit var t: TestServices

    private fun vm() = t.track(TrashViewModel(t.sets(), t.sync, t.messages)).shown { it.state }

    @Before
    fun setUp() {
        Dispatchers.setMain(UnconfinedTestDispatcher())
        paths = PathServer(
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
}
