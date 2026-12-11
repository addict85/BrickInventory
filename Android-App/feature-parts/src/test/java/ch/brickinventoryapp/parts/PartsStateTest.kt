package ch.brickinventoryapp.parts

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
import ch.brickinventoryapp.parts.ui.TwoLists
import ch.brickinventoryapp.parts.ui.figuresState
import ch.brickinventoryapp.parts.ui.partsState
import ch.brickinventoryapp.state.ui.viewmodel.Fetched
import ch.brickinventoryapp.state.ui.viewmodel.Revalidated
import ch.brickinventoryapp.uistate.ErrorClass
import ch.brickinventoryapp.uistate.ListView
import ch.brickinventoryapp.uistate.Load
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The parts and figures tabs' state from their inputs — without a ViewModel or network. How the
 * source is followed and refreshed is RevalidatedTest's; here: what the tabs make of it.
 *
 * Counter-checks (measured red as patches, :feature-parts:testDebugUnitTest):
 *   parts-extras-error-dropped   partsState() ignores a failed key-figure fetch → red
 *                                „a failed side fetch leaves the list and offers the retry“
 *   parts-never-loaded-shows     the rows of a never loaded source are shown → red
 *                                „a never loaded source shows nothing and empties nothing“
 *
 * Counter-checks, measured red as patches (patch since removed):
 *   figures-offline-without-timestamp  without network the figures do not show how old their state is
 *       → red “the figure list does not wait for the key figures”
 */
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
            flowOf(PartsExtras(Fetched<PartsMetricsView?>(null, failure), ok(emptyList()), ok(emptyList()), ok(emptyList())))
        ).first()
        assertEquals(listOf("3001"), st.parts.map { it.partNumber })
        assertEquals(failure, st.extrasFetch)
    }

    @Test
    fun `a never loaded source shows nothing and empties nothing`() = runTest {
        val st = partsState(
            flowOf(PartsFilter()),
            flowOf(Revalidated(lists.copy(state = null), Load.Loads)),
            flowOf(PartsExtras(ok(null), ok(emptyList()), ok(emptyList()), ok(emptyList())))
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
            flowOf(Revalidated(figures, Load.Data(Unit, 2L))),
            flowOf(Fetched<MinifigsMetricsView>(null, failure))
        ).first()
        assertEquals(listOf("sw0001"), st.minifigs.map { it.figNumber })
        assertEquals(failure, st.metricsFetch)
        assertEquals("offline with its time", 2L, st.minifigsOfflineStatus)
        assertEquals("han" to ListView.TABLE, st.minifigsQuery to st.minifigsView)
    }
}
