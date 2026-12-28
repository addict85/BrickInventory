package ch.brickinventoryapp.parts

import ch.brickinventoryapp.model.domain.FigureOrder
import ch.brickinventoryapp.model.domain.FigureView
import ch.brickinventoryapp.model.domain.ManualMinifigView
import ch.brickinventoryapp.model.domain.ManualPartView
import ch.brickinventoryapp.model.domain.MinifigsMetricsView
import ch.brickinventoryapp.model.domain.PartView
import ch.brickinventoryapp.model.domain.PartsMetricsView
import ch.brickinventoryapp.model.local.Local
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.parts.ui.PartsExtras
import ch.brickinventoryapp.parts.ui.PartsFilter
import ch.brickinventoryapp.parts.ui.PartsUiState
import ch.brickinventoryapp.parts.ui.TwoLists
import ch.brickinventoryapp.parts.ui.figuresState
import ch.brickinventoryapp.parts.ui.partsState
import ch.brickinventoryapp.state.ui.viewmodel.Fetched
import ch.brickinventoryapp.state.ui.viewmodel.Revalidated
import ch.brickinventoryapp.uistate.ErrorClass
import ch.brickinventoryapp.uistate.ListView
import ch.brickinventoryapp.uistate.Load
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Runnable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.coroutines.CoroutineContext

/**
 * The parts and figures tabs' state from their inputs — without a ViewModel or network. How the
 * source is followed and refreshed is RevalidatedTest's; here: what the tabs make of it.
 *
 * Counter-checks (measured red as patches, :feature-collection:testDebugUnitTest):
 *   parts-extras-error-dropped   partsState() ignores a failed key-figure fetch → red
 *                                „a failed side fetch leaves the list and offers the retry“
 *   parts-never-loaded-shows     the rows of a never loaded source are shown → red
 *                                „a never loaded source shows nothing and empties nothing“
 *
 *   sort-on-every-extra          the sort sits in the combine with the side fetches again → red
 *                                „a side fetch arriving keeps the sorted list and sorts on compute“ (same instance)
 *   sort-on-main                 `.flowOn(compute)` removed from the sorted listing → red, same test (no dispatch)
 *   duplicates-kept              unique() returns its input → red „one tile per part and color“
 *
 * Counter-checks, measured red as patches (patch since removed):
 *   figures-offline-without-timestamp  without network the figures do not show how old their state is
 *       → red “the figure list does not wait for the key figures”
 */
@OptIn(ExperimentalCoroutinesApi::class)
class PartsStateTest {

    private val failure = Load.Failure(ErrorClass.SERVER, Message.Text("weg"))
    private fun <T> ok(v: T?) = Fetched(v, Load.Data(Unit))
    private val part = PartView(partNumber = "3001", colorId = 5, colorName = "Red")
    private val lists = Local(listOf(TwoLists(listOf(part), listOf(ManualPartView(partNumber = "3002")))), 1L)

    @Test
    fun `a failed side fetch leaves the list and offers the retry`() = runTest {
        val st = partsState(
            flowOf(PartsFilter()),
            flowOf(Revalidated(lists, Load.Data(Unit))),
            flowOf(PartsExtras(Fetched<PartsMetricsView?>(null, failure), ok(emptyList()), ok(emptyList()), ok(emptyList()))),
            Dispatchers.Unconfined,
        ).first()
        assertEquals(listOf("3001"), st.parts.map { it.partNumber })
        assertEquals(failure, st.extrasFetch)
    }

    @Test
    fun `a never loaded source shows nothing and empties nothing`() = runTest {
        val st = partsState(
            flowOf(PartsFilter()),
            flowOf(Revalidated(lists.copy(state = null), Load.Loading)),
            flowOf(PartsExtras(ok(null), ok(emptyList()), ok(emptyList()), ok(emptyList()))),
            Dispatchers.Unconfined,
        ).first()
        assertTrue(st.parts.isEmpty())
        assertNull("manual parts not known yet", st.manualParts)
    }

    @Test
    fun `the figure list does not wait for the key figures and a failure leaves it`() = runTest {
        val figures = Local(listOf(TwoLists(listOf(FigureView(figNumber = "sw0001")), emptyList<ManualMinifigView>())), 2L)
        val st = figuresState(
            flowOf("han"),
            flowOf(ListView.TABLE),
            flowOf(FigureOrder.DEFAULT),
            flowOf(Revalidated(figures, Load.Data(Unit, 2L))),
            flowOf(Fetched<MinifigsMetricsView>(null, failure)),
            Dispatchers.Unconfined,
        ).first()
        assertEquals(listOf("sw0001"), st.minifigs.map { it.figNumber })
        assertEquals(failure, st.metricsFetch)
        assertEquals("offline with its time", 2L, st.minifigsOfflineStatus)
        assertEquals("han" to ListView.TABLE, st.minifigsQuery to st.minifigsView)
    }

    /** Counts what runs on it; runs it right away, so the test needs no scheduler. */
    private class CountingDispatcher : CoroutineDispatcher() {
        var dispatched = 0
        override fun dispatch(context: CoroutineContext, block: Runnable) {
            dispatched++
            block.run()
        }
    }

    @Test
    fun `a side fetch arriving keeps the sorted list and sorts on compute`() = runTest {
        val compute = CountingDispatcher()
        val extras = MutableStateFlow(PartsExtras(ok(null), ok(emptyList()), ok(emptyList()), ok(emptyList())))
        val fromSets = (1..50).map { PartView(partNumber = "p$it", colorId = it, colorName = "c$it") }
        val many = Local(listOf(TwoLists(fromSets, emptyList<ManualPartView>())), 1L)
        val states = mutableListOf<PartsUiState>()
        val job = launch(UnconfinedTestDispatcher(testScheduler)) {
            partsState(flowOf(PartsFilter()), flowOf(Revalidated(many, Load.Data(Unit))), extras, compute).toList(states)
        }
        extras.value = extras.value.copy(stats = ok(PartsMetricsView()))
        job.cancel()
        assertEquals("one state per side fetch", 2, states.size)
        assertSame("sorted once, not again for the key figures", states[0].parts, states[1].parts)
        assertTrue("the sort ran on the compute dispatcher", compute.dispatched > 0)
    }

    @Test
    fun `one tile per part and color`() = runTest {
        val twice = Local(listOf(TwoLists(listOf(part, part.copy(), part.copy(colorId = 6)), emptyList<ManualPartView>())), 1L)
        val st = partsState(
            flowOf(PartsFilter()),
            flowOf(Revalidated(twice, Load.Data(Unit))),
            flowOf(PartsExtras(ok(null), ok(emptyList()), ok(emptyList()), ok(emptyList()))),
            Dispatchers.Unconfined,
        ).first()
        assertEquals(listOf(5, 6), st.parts.map { it.colorId })
    }
}
