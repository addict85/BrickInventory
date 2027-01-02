package ch.brickinventoryapp.parts

import androidx.lifecycle.SavedStateHandle
import ch.brickinventoryapp.dataremote.testing.PathServer
import ch.brickinventoryapp.dataremote.testing.text
import ch.brickinventoryapp.model.data.ScopeFilter
import ch.brickinventoryapp.model.data.SparePartChoice
import ch.brickinventoryapp.model.domain.CategoryChoice
import ch.brickinventoryapp.model.domain.ColorPicker
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.FigureEntry
import ch.brickinventoryapp.model.domain.PartEntry
import ch.brickinventoryapp.parts.ui.PartsFilter
import ch.brickinventoryapp.parts.ui.viewmodel.MinifigsViewModel
import ch.brickinventoryapp.parts.ui.viewmodel.PartsViewModel
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.testing.TestServices
import ch.brickinventoryapp.state.testing.newProcess
import ch.brickinventoryapp.state.testing.shown
import ch.brickinventoryapp.uistate.ListView
import ch.brickinventoryapp.uistate.Load
import ch.brickinventoryapp.uistate.loading
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestCoroutineScheduler
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * Parts and figures ViewModel, run against the rules of a PathServer without network
 * (onTick): fetches and the store run on the test clock, no test waits in real time.
 * A process death is a new ViewModel with the same SavedStateHandle in new services.
 *
 * Counter-checks:
 *   A  in PartsViewModel.filter() `wanted[F_FILTER] = newValue` removed (filter no longer in the SavedStateHandle)
 *      → red “filter and view survive …”
 *   parts-account-filter-remembered  (measured red as a patch) the account filter kept in the SavedStateHandle and
 *      restored after a process death → red “… not the account filter”
 *   figures-search-forgotten    (measured red as a patch) MinifigsViewModel does not read the search back
 *      → red “search and view of the figures survive …”
 *   parts-load-on-show    (measured red as a patch) the color catalog without the server address as trigger
 *      → red “whoever shows the tab gets …”
 *   B  in LocalApplication.manualParts the branch EditPart removed → red “a
 *      changed part is in the store …”
 *   C  in applyChangeTo() back to `error ?: text(err_unknown)` → red “an error
 *      the session layer already reports stays silent”
 *   D  in setPartLocation() the debounce removed → red “the storage location is
 *      saved debounced …”
 *   E  in StoreAccountView the getManualParts call without `a.storageLocation`, or the figures'
 *      store fetch (MinifigsRepositoryImpl) sends a search text → each red “search text and
 *      storage location also reach the manually added pieces” (storage resp. “manual figures fetched”)
 *   F  getMinifigStats without the view → red “the figures' account filter …”
 *   G  in PartsApi.getManualParts `@Query("search")` changed to `@Query("q")` → red “search text and
 *      storage location also reach the manually added pieces” (“manual parts”)
 *   H  in Parts.loadMetrics the failure branch left empty → red “a failed key-figure fetch keeps
 *      the list and offers a retry” (extrasFetch stays Data)
 *   I  addPart()/addMinifig() without `_returned.value = …` on failure → red “a refused part or figure …”
 *   J  MinifigsViewModel refreshing only an empty store → red “a figure added elsewhere shows …”
 *
 * Counter-checks, measured red as patches (patch since removed):
 *   interval-asynchronous  PathServer.onTick runs fetches on OkHttp threads again instead of the calling thread
 *       → red “a changed part is in the store without fetching the list again”
 *   part-edit-without-store  a changed part does not change the store
 *       → red “a changed part is in the store without fetching the list again”
 *   parts-location-without-debounce  the storage location of a part goes out on every keystroke (no debounce)
 *       → red “the storage location is saved debounced and shown in the open dialog”
 *   parts-store-despite-account  with an account filter the parts still show the store instead of the account view
 *       → red “the account filter of the parts travels along, that of another view does not”
 *   parts-table-from-store  the table ("in sets") comes from the store instead of the server
 *       → red “filter and view survive a process death and travel along, the account filter does not”
 */
@OptIn(ExperimentalCoroutinesApi::class)
class PartsViewModelTest {

    private val clock = TestCoroutineScheduler()
    private val tick = UnconfinedTestDispatcher(clock)
    private lateinit var paths: PathServer
    private lateinit var t: TestServices

    /** [shown]: observed as by the screen; the states only run while observed. */
    private fun vm(wanted: SavedStateHandle = SavedStateHandle(), t: TestServices = this.t, shown: Boolean = true) =
        t.track(PartsViewModel(t.area(), t.changes, t.scrollMemory, t.parts(), t.accountView, wanted))
            .let { if (shown) it.shown { v -> v.partsState } else it }

    private fun minifigsVm(wanted: SavedStateHandle = SavedStateHandle(), t: TestServices = this.t, shown: Boolean = true) =
        t.track(MinifigsViewModel(t.area(), t.changes, t.figures(), t.accountView, wanted))
            .let { if (shown) it.shown { v -> v.minifigsState } else it }

    @Before
    fun setUp() {
        Dispatchers.setMain(tick)
        paths = PathServer(
            "/api/v2/parts" to """{"success":true,"total":1,"parts":[{"part_number":"3001","color_id":5,"color_name":"Red"}]}""",
            "/api/v2/parts/manual" to """{"success":true,"parts":[]}""",
            "/api/v2/minifigs" to """{"success":true,"figs":[{"fig_number":"sw0001"}]}""",
            "/api/v2/parts/stats" to """{"success":true}""",
            "/api/v2/parts/3001/5" to """{"success":true}""",
            "/api/v2/parts/3001/5/storage" to """{"success":true,"storage":"Kiste 3"}""",
            "/api/v2/parts/3001/5/sets" to """{"success":true,"item":{"number":"3001","color_id":5},
                "sets":[{"set_number":"75192-1","quantity":4}]}""",
        )
        t = TestServices(paths.onTick(), io = tick)
    }

    @After
    fun tearDown() {
        t.cleanUp()
        Dispatchers.resetMain()
        paths.server.shutdown()
    }

    @Test
    fun `a failed key-figure fetch keeps the list and offers a retry`() {
        paths.codes["/api/v2/parts/stats"] = 500
        val vm = vm()
        vm.loadParts()
        assertTrue("List loaded", vm.partsState.value.parts.isNotEmpty())
        assertTrue("Error in the state", vm.partsState.value.extrasFetch is Load.Failure)

        paths.codes.remove("/api/v2/parts/stats")
        paths.responses["/api/v2/parts/stats"] = """{"success":true,"stats":{"unique_parts":1,"unique_colors":1,"total_parts":4}}"""
        val asked = paths.requestsTo("GET /api/v2/parts/stats").size
        vm.retryExtras()
        assertEquals("the metrics asked again", asked + 1, paths.requestsTo("GET /api/v2/parts/stats").size)
        assertTrue("Metrics there", vm.partsState.value.partsStats != null)
    }

    @Test
    fun `filter and view survive a process death and travel along, the account filter does not`() {
        val wanted = SavedStateHandle()
        val first = vm(wanted)
        first.setScope(ScopeFilter.View.PARTS, "own")
        first.setPartsColorFilter(ColorPicker.Color("5"))
        first.setPartsCategoryFilter(CategoryChoice.Category("11"))
        first.setPartsSpare(SparePartChoice.ONLY)
        first.setPartsView(ListView.TABLE)
        first.setPartsOrder(PartsFilter.Order.QUANTITY)
        first.setPartsQuery("brick")
        assertTrue("before with account", "accounts=own" in paths.requestsTo("GET /api/v2/parts?").last())

        paths.newProcess(io = tick) { paths, t ->
            val newValue = vm(wanted, t)
            assertEquals(
                PartsFilter(
                    "brick",
                    SparePartChoice.ONLY,
                    ListView.TABLE,
                    PartsFilter.Order.QUANTITY,
                    ColorPicker.Color("5"),
                    CategoryChoice.Category("11")
                ),
                newValue.partsState.value.filter
            )
            assertNull("the account filter only lives in memory", newValue.accountFor(ScopeFilter.View.PARTS))
            newValue.loadParts()
            assertTrue("List loaded", newValue.partsState.value.parts.isNotEmpty())
            val fetch = paths.requestsTo("GET /api/v2/parts?").single()
            assertTrue(fetch, listOf("color=5", "category=11", "spare=1", "with_sets=1", "search=brick").all { it in fetch })
            assertTrue(fetch, "accounts=" !in fetch)
        }
    }

    @Test
    fun `search and view of the figures survive a process death, the account filter does not`() {
        val wanted = SavedStateHandle()
        val first = minifigsVm(wanted)
        first.setScope(ScopeFilter.View.MINIFIGS, "own")
        first.setMinifigsQuery("han")
        first.setMinifigsView(ListView.TABLE)

        paths.newProcess(io = tick) { _, t ->
            val newValue = minifigsVm(wanted, t)
            assertEquals("han" to ListView.TABLE, newValue.minifigsState.value.let { it.minifigsQuery to it.minifigsView })
            assertNull(newValue.accountFor(ScopeFilter.View.MINIFIGS))
        }
    }

    @Test
    fun `whoever shows the tab gets list, colors and filter values, the figures only once`() {
        val vm = vm(shown = false)
        val fig = minifigsVm(shown = false)
        val before = CoroutineScope(tick).launch { vm.partsState.collect {} }
        assertTrue("no fetch without a server", paths.requestsTo("GET /api/v2/parts").isEmpty())
        before.cancel()
        // Away longer than WHILE_SHOWN: the state no longer runs.
        clock.advanceTimeBy(6_000)
        t.session.loginChanged(paths.server.url("/").toString(), loggedIn = true)
        assertTrue("no fetch without an observer", paths.requestsTo("GET /api/v2/parts").isEmpty())
        val page = CoroutineScope(tick).launch { vm.partsState.collect {} }
        for (path in listOf(
            "GET /api/v2/parts?",
            "GET /api/v2/parts/brick-colors",
            "GET /api/v2/parts/colors",
            "GET /api/v2/parts/categories"
        ))
            assertTrue(path, paths.requestsTo(path).isNotEmpty())
        page.cancel()

        CoroutineScope(tick).launch { fig.minifigsState.collect {} }.cancel()
        val minifigsFetches = paths.requestsTo("GET /api/v2/minifigs").size
        assertTrue("the figures loaded", minifigsFetches > 0 && fig.minifigsState.value.minifigs.isNotEmpty())
        CoroutineScope(tick).launch { fig.minifigsState.collect {} }.cancel()
        assertEquals("already there: not once more", minifigsFetches, paths.requestsTo("GET /api/v2/minifigs").size)
    }

    /** The store alone never hears of it; before, the filled tab asked only after a pull or a restart. */
    @Test
    fun `a figure added elsewhere shows when the figures tab is opened again`() {
        val fig = minifigsVm(shown = false)
        t.session.loginChanged(paths.server.url("/").toString(), loggedIn = true)
        CoroutineScope(tick).launch { fig.minifigsState.collect {} }.cancel()
        clock.advanceTimeBy(6_000)
        paths.responses["/api/v2/minifigs"] = """{"success":true,"figs":[{"fig_number":"sw0001"},{"fig_number":"sw0002"}]}"""
        CoroutineScope(tick).launch { fig.minifigsState.collect {} }
        assertEquals(listOf("sw0001", "sw0002"), fig.minifigsState.value.minifigs.map { it.figNumber })
    }

    @Test
    fun `search text and storage location also reach the manually added pieces`() {
        // Otherwise the text filters the set parts, and the manual tiles
        // above them stay as is.
        val vm = vm()
        vm.setStorageFilter(ScopeFilter.View.PARTS, "Keller")
        vm.setPartsQuery("stein")
        clock.advanceTimeBy(400)
        vm.loadParts()
        assertTrue("manual parts", paths.requestsTo("GET /api/v2/parts/manual?").any { "search=stein" in it })
        val parts = paths.requestsTo("GET /api/v2/parts/manual?").last { "search=stein" in it }
        assertTrue(parts, "storage=Keller" in parts)

        // Without an account filter, figure search searches the store; the fetch is unfiltered.
        val fig = minifigsVm()
        fig.setMinifigsQuery("han")
        fig.loadMinifigs()
        val figures = paths.requestsTo("GET /api/v2/minifigs/manual")
        assertTrue("manual figures fetched: $figures", figures.isNotEmpty() && figures.none { "search=" in it })
    }

    @Test
    fun `the account filter of the figures travels with list, key figures and manual figures`() {
        val vm = minifigsVm()
        vm.setScope(ScopeFilter.View.MINIFIGS, "own")
        for (path in listOf("GET /api/v2/minifigs?", "GET /api/v2/minifigs/stats?", "GET /api/v2/minifigs/manual?")) {
            assertTrue(path, paths.requestsTo(path).any { "accounts=own" in it })
        }
    }

    @Test
    fun `the account filter of the parts travels along, that of another view does not`() {
        val vm = vm()
        vm.setScope(ScopeFilter.View.PARTS, "own")
        assertTrue("List loaded", vm.partsState.value.parts.isNotEmpty())
        assertTrue("accounts=own" in paths.requestsTo("GET /api/v2/parts?").last())
        val before = paths.requestsTo("GET /api/v2/parts?").size
        vm.setScope(ScopeFilter.View.GALLERY, "own")
        assertEquals(before, paths.requestsTo("GET /api/v2/parts?").size)
    }

    @Test
    fun `a changed part is in the store without fetching the list again`() {
        paths.responses["/api/v2/parts/manual"] = """{"success":true,"parts":[{"part_number":"3001","color_id":5,"quantity":1}]}"""
        val vm = vm()
        vm.loadParts()
        assertEquals(listOf(1), vm.partsState.value.manualParts?.map { it.quantity })
        val fetches = paths.requestsTo("GET /api/v2/parts/manual").size
        vm.updatePart("3001", 5, quantity = 3)
        assertEquals("the new quantity from the store", listOf(3), vm.partsState.value.manualParts?.map { it.quantity })
        assertEquals("without a new fetch", fetches, paths.requestsTo("GET /api/v2/parts/manual").size)
        assertEquals("t${R.string.vm_saved}", t.messages.text)
        assertTrue(paths.requestsTo("PUT /api/v2/parts/3001/5").isNotEmpty())
    }

    @Test
    fun `an error the session layer already reports stays silent`() {
        paths.codes["/api/v2/parts/3001/5"] = 401
        val vm = vm()
        vm.markPartForDeletion("3001", 5, null, "Stein 2x4")
        vm.delete.execute()
        assertTrue("Response there", paths.requestsTo("DELETE /api/v2/parts/3001/5").isNotEmpty())
        assertNull("A 401 is already reported — no second, empty sentence here", t.messages.text)
    }

    @Test
    fun `the storage location is saved debounced and shown in the open dialog`() {
        val vm = vm()
        vm.openSetItem("3001", 5)
        assertTrue("Dialog loaded", !vm.setItemState.value.fetch.loading)
        assertEquals("75192-1", vm.setItemState.value.sets.single().setNumber)

        vm.setPartLocation("3001", 5, "Ki")
        vm.setPartLocation("3001", 5, "Kiste 3")
        clock.advanceTimeBy(500)
        assertTrue("Nothing goes out before the quiet period", paths.requestsTo("PUT /api/v2/parts/3001/5/storage").isEmpty())
        clock.advanceTimeBy(400)
        assertTrue("saved", vm.setItemState.value.header?.storage == "Kiste 3")
        assertEquals(1, paths.requestsTo("PUT /api/v2/parts/3001/5/storage").size)
    }

    // Filter and open sheet go with the ViewModel itself (SessionScopeTest); the parts come from the store.
    @Test
    fun `after sign-out no parts are left`() {
        val vm = vm()
        vm.loadParts()
        assertTrue("loaded", vm.partsState.value.parts.isNotEmpty())
        t.signOut()
        assertTrue(vm.partsState.value.parts.isEmpty())
    }

    @Test
    fun `a refused part or figure comes back with what was typed and the reason`() {
        paths.codes["/api/v2/parts"] = 500
        paths.codes["/api/v2/minifigs"] = 500
        val part = PartEntry("3001", colorId = 5, quantity = 7, condition = Condition.USED, storageLocation = "Kiste 3")
        val parts = vm()
        parts.addPart(part)
        assertEquals(part, parts.returned.value?.entry)
        assertEquals("the form says why", t.messages.text, parts.returned.value?.reason)
        parts.returnedTaken()
        assertNull(parts.returned.value)

        val figure = FigureEntry("sw0001", blNumber = "sw1", quantity = 2)
        val figures = minifigsVm()
        figures.addMinifig(figure)
        assertEquals(figure, figures.returned.value?.entry)
    }
}
