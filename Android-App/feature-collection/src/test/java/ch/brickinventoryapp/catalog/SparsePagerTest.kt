package ch.brickinventoryapp.catalog

import ch.brickinventoryapp.catalog.ui.viewmodel.Page
import ch.brickinventoryapp.catalog.ui.viewmodel.Paged
import ch.brickinventoryapp.catalog.ui.viewmodel.SparsePager
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.uistate.Load
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The catalog's pager: pages by number, one generation per filter, and what was loaded comes back
 * when the list is observed again with the same filter.
 *
 * Counter-checks (measured red as patches, :feature-collection:testDebugUnitTest):
 *   pager-old-generation-writes  flatMapLatest replaced by flatMapMerge → red „a late page of an old filter …“
 *   pager-keeps-nothing          the kept generation never reused → red „observing again with the same filter …“
 *   pager-edit-ignored           edit() does not reach the pages → red „a mark changes the loaded entries …“
 *   pager-keeps-stale-pages      the cancel of pages outside the window removed → red „a page flung past …“
 */
@OptIn(ExperimentalCoroutinesApi::class)
class SparsePagerTest {

    /** Entries „filter:page“; the old filter's page 2 answers late. */
    private val asked = mutableListOf<String>()
    private val pager = SparsePager<String, String>(restMs = 0) { f, page ->
        asked += "$f:$page"
        if (f == "old" && page == 2) delay(1_000)
        Outcome.Success(Page(listOf("$f:$page"), 120))
    }

    private fun TestScope.observe(filters: MutableStateFlow<String>): Pair<Job, MutableStateFlow<Paged<String>>> {
        val seen = MutableStateFlow(Paged<String>())
        return backgroundScope.launch { pager.pages(filters, emptyFlow()).collect { seen.value = it } } to seen
    }

    @Test
    fun `a late page of an old filter does not reach the new list`() = runTest {
        val filters = MutableStateFlow("old")
        val (_, seen) = observe(filters)
        runCurrent()
        pager.ensure(2)
        runCurrent()
        filters.value = "new"
        runCurrent()
        advanceTimeBy(2_000)
        runCurrent()
        assertEquals(mapOf(1 to listOf("new:1")), seen.value.pages)
        assertEquals(Load.Data(Unit), seen.value.fetch)
    }

    @Test
    fun `observing again with the same filter shows the kept pages without a fetch`() = runTest {
        val filters = MutableStateFlow("a")
        val (first, _) = observe(filters)
        runCurrent()
        pager.ensure(3)
        runCurrent()
        first.cancel()
        val (_, seen) = observe(filters)
        runCurrent()
        assertEquals(setOf(1, 3), seen.value.pages.keys)
        assertEquals(listOf("a:1", "a:3"), asked)
    }

    @Test
    fun `a mark changes the loaded entries, and a page is fetched only once`() = runTest {
        val filters = MutableStateFlow("a")
        val (_, seen) = observe(filters)
        runCurrent()
        pager.ensure(2)
        pager.ensure(2)
        pager.visible(2, 2)
        runCurrent()
        assertEquals(listOf("a:1", "a:2", "a:3"), asked)
        pager.edit { if (it == "a:2") "a:2*" else it }
        runCurrent()
        assertEquals(listOf("a:2*"), seen.value.pages[2])
        assertTrue(seen.value.loading.isEmpty())
    }

    @Test
    fun `a failed first page is the list error, and again fetches it anew`() = runTest {
        var broken = true
        val p = SparsePager<String, String>(
            0
        ) { _, _ -> if (broken) Outcome.Failure.Server(503) else Outcome.Success(Page(listOf("x"), 1)) }
        val again = MutableSharedFlow<Unit>(extraBufferCapacity = 1)
        val seen = MutableStateFlow(Paged<String>())
        backgroundScope.launch { p.pages(MutableStateFlow("a"), again).collect { seen.value = it } }
        runCurrent()
        assertTrue(seen.value.fetch is Load.Failure)
        broken = false
        again.tryEmit(Unit)
        runCurrent()
        assertEquals(mapOf(1 to listOf("x")), seen.value.pages)
    }

    @Test
    fun `a page flung past is cancelled, the pages of the new window load`() = runTest {
        val cancelled = mutableListOf<Int>()
        val slow = SparsePager<String, String>(restMs = 0) { _, page ->
            if (page > 1) {
                try { delay(10_000) } catch (e: kotlinx.coroutines.CancellationException) {
                    cancelled += page
                    throw e
                }
            }
            Outcome.Success(Page(listOf("p$page"), 1_000))
        }
        val seen = MutableStateFlow(Paged<String>())
        backgroundScope.launch { slow.pages(MutableStateFlow("a"), emptyFlow()).collect { seen.value = it } }
        runCurrent()
        slow.visible(2, 2)
        runCurrent()
        slow.visible(9, 9)
        runCurrent()
        assertEquals(listOf(2, 3), cancelled.sorted())
        assertEquals(setOf(8, 9, 10), seen.value.loading)
        advanceTimeBy(10_001)
        runCurrent()
        assertEquals(setOf(1, 8, 9, 10), seen.value.pages.keys)
    }
}
