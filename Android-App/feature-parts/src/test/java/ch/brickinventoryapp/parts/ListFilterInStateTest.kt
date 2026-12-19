package ch.brickinventoryapp.parts

import androidx.lifecycle.SavedStateHandle
import ch.brickinventoryapp.data.testing.PathServer
import ch.brickinventoryapp.dataparts.testing.testPartsRepository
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
 * A list filter belongs in the list's state, not in the call.
 *
 * ── The finding ──────────────────────────────────────────────────────────────
 * The gallery holds search text, theme and sorting in GalleryUiState; EVERY
 * loader reads them there. The parts list held its search text in a local
 * variable of the screen (`var searchQuery by rememberSaveable`) and passed
 * it along as an argument — `loadParts(search = …)`.
 *
 * That meant only whoever loaded from the search field knew the filter. Every other
 * path loaded unfiltered:
 *
 *   - `onLoadMore(page)` fetched page 2 of the WHOLE stock and appended it to
 *     a filtered page 1; `partsTotal` came from the same unfiltered
 *     query, so infinite scroll was computing against a foreign number.
 *   - `onRefresh` explicitly passed `search = null` — the list jumped to the
 *     whole stock while the search field next to it kept showing the text.
 *
 * The same shape as the gallery's second loader (GalleryLoadsFilteredTest):
 * one path carries the filter along, a second does not. As long as the filter is a
 * parameter, this second path can keep reappearing — as a field in the
 * state, it cannot.
 *
 * ── Why only these three names ──────────────────────────────────────────────
 * `search`, `theme`, `sort` are the filters that restrict a LIST and
 * next to which a total count stands. That is exactly where the damage comes from:
 * paged pages and a total count from different queries.
 *
 * ALL loaders under ui/ are checked, not just MainViewModel's:
 * CatalogViewModel pages the same way (ensureCatalogPage) and also holds its
 * filters in the state. If the rule were limited to MainViewModel, of all
 * screens the second paging one would be allowed to break it.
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
            // Page 1 fetches the manual parts along; only load more after that, otherwise
            // loading more cancels this fetch.
            assertTrue("manual parts", vm.partsState.value.manualParts != null)
            vm.loadParts(page = 2)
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
