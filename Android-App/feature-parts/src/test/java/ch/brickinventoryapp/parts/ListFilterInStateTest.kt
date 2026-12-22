package ch.brickinventoryapp.parts

import androidx.lifecycle.SavedStateHandle
import ch.brickinventoryapp.datacollection.parts.testing.testPartsRepository
import ch.brickinventoryapp.dataremote.testing.PathServer
import ch.brickinventoryapp.model.data.ScopeFilter
import ch.brickinventoryapp.parts.ui.PartsFilter
import ch.brickinventoryapp.parts.ui.viewmodel.PartsViewModel
import ch.brickinventoryapp.state.testing.TestServices
import ch.brickinventoryapp.state.testing.shown
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * A list filter belongs in the list's state, not in the call: as long as it is a parameter, a second
 * path (loading more, refresh) can load unfiltered and append a foreign page to a filtered first page,
 * with a total count from another query. `search`, `theme` and `sort` restrict a list next to a total;
 * every paging loader under ui/ (also CatalogViewModel) holds them in its state.
 *
 * Counter-checks (planned, verify in test phase):
 *   A  PartsViewModel loads the next page without the search text of its state → red
 *      “first page, loading more and manual parts carry view and search text”
 */
@OptIn(ExperimentalCoroutinesApi::class)
class ListFilterInStateTest {

    /**
     * Run: the first page, loading more, and the manual parts section
     * carry the view and the search text (PartsViewModel against a PathServer without network).
     * Counter-check: in PartsViewModel.manualParts
     * `teileSicht` → `null` → red “… without accounts=own”.
     */
    @Test
    fun `first page, loading more and manual parts carry view and search text`() {
        Dispatchers.setMain(UnconfinedTestDispatcher())
        val paths = PathServer(
            "/api/v2/parts" to """{"success":true,"total":900,"parts":[{"part_number":"3001"}]}""",
            "/api/v2/parts/manual" to """{"success":true,"parts":[{"part_number":"3002"}]}"""
        )
        val t = TestServices(paths.onTick(), io = Dispatchers.Main)
        try {
            val vm = t.track(
                PartsViewModel(
                    t.area(),
                    t.changes,
                    t.scrollMemory,
                    testPartsRepository(t.api),
                    t.accountView,
                    SavedStateHandle(mapOf("teile_filter" to PartsFilter(search = "Stein")))
                )
            ).shown { it.partsState }
            vm.setScope(ScopeFilter.View.PARTS, "own")
            // The account view pages through the whole list itself; each page carries the filter.
            assertTrue("manual parts", vm.partsState.value.manualParts != null)
            assertTrue("second page", paths.requestsTo("page=2").isNotEmpty())
            val fetches = paths.requestsTo("GET /api/v2/parts?") + paths.requestsTo("GET /api/v2/parts/manual")
            assertTrue("Not two pages: $fetches", fetches.count { it.startsWith("GET /api/v2/parts?") } >= 2)
            for (a in fetches) for (part in listOf("accounts=own", "search=Stein")) assertTrue("$a without $part", part in a)
        } finally {
            t.cleanUp()
            Dispatchers.resetMain()
            paths.server.shutdown()
        }
    }
}
