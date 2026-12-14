package ch.brickinventoryapp.state

import ch.brickinventoryapp.model.local.Local
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.state.ui.viewmodel.Requests
import ch.brickinventoryapp.state.ui.viewmodel.Revalidated
import ch.brickinventoryapp.state.ui.viewmodel.WHILE_SHOWN
import ch.brickinventoryapp.state.ui.viewmodel.afterPause
import ch.brickinventoryapp.state.ui.viewmodel.refreshingOn
import ch.brickinventoryapp.state.ui.viewmodel.revalidated
import ch.brickinventoryapp.uistate.Load
import ch.brickinventoryapp.uistate.errorMessage
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.onStart
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The screens' loading pattern without a ViewModel: a stored list per query, a refresh only when
 * the refresh key or a trigger says so, and observing as the only switch.
 *
 * Counter-checks (measured red as patches, :core-state:testDebugUnitTest):
 *   revalidated-refresh-per-query  revalidated() refreshes on every query instead of per refresh key →
 *                                  red „a query with the same refresh key asks no server“
 *   revalidated-offline-as-error   a transient failure with stored rows counts as an error →
 *                                  red „without network the stored rows count, with their time“
 *   while-shown-without-grace      WHILE_SHOWN without the five seconds → red „returning within …“
 *   after-pause-delays-first       afterPause() debounces the first value too → red „the first value …“
 *   revalidated-old-query-writes   flatMapMerge instead of flatMapLatest → red „after a query change …“
 *   requests-lost-before-observing Requests counts only new values → red „a request made before observing …“
 */
@OptIn(ExperimentalCoroutinesApi::class)
class RevalidatedTest {

    /** Stored rows per query; [refreshed] records each refresh with its query. */
    private class Store(start: Local<String> = Local(listOf("a"), 1L)) {
        val rows = MutableStateFlow(mapOf("" to start))
        val refreshed = mutableListOf<String>()
        fun source(q: String) = rows.map { it[q] ?: Local(emptyList(), null) }
    }

    private fun TestScope.shown(flow: Flow<Revalidated<String>>): StateFlow<Revalidated<String>?> {
        val s = MutableStateFlow<Revalidated<String>?>(null)
        backgroundScope.launch { flow.collect { s.value = it } }
        return s
    }

    @Test
    fun `the list follows the store, without a fetch per change`() = runTest {
        val store = Store()
        val st = shown(
            flowOf("").revalidated(store::source, { q ->
                store.refreshed += q
                Outcome.Success(Unit)
            }, flowOf(Unit))
        )
        runCurrent()
        assertEquals(listOf("a"), st.value?.local?.list)
        store.rows.value = mapOf("" to Local(listOf("a", "b"), 2L))
        runCurrent()
        assertEquals(listOf("a", "b"), st.value?.local?.list)
        assertEquals(1, store.refreshed.size)
    }

    @Test
    fun `after a query change only the new query's rows show`() = runTest {
        // One source per query: only the old one changes afterwards.
        val sources = mapOf("" to MutableStateFlow(Local(listOf("a"), 1L)), "x" to MutableStateFlow(Local(listOf("x1"), 1L)))
        val q = MutableStateFlow("")
        val st = shown(q.revalidated({ sources.getValue(it) }, { Outcome.Success(Unit) }, flowOf(Unit)))
        runCurrent()
        q.value = "x"
        runCurrent()
        sources.getValue("").value = Local(listOf("late"), 2L)
        runCurrent()
        assertEquals(listOf("x1"), st.value?.local?.list)
    }

    @Test
    fun `a query with the same refresh key asks no server, a new key and a trigger do`() = runTest {
        val store = Store()
        val q = MutableStateFlow("")
        val again = MutableSharedFlow<Unit>()
        shown(
            q.revalidated(
                store::source,
                { k ->
                    store.refreshed += k
                    Outcome.Success(Unit)
                },
                again.onStart { emit(Unit) },
                refreshOf = { it.length > 2 }
            )
        )
        runCurrent()
        q.value = "x"
        runCurrent()
        assertEquals("the filter only queries the store", listOf(""), store.refreshed)
        q.value = "xyz"
        runCurrent()
        again.emit(Unit)
        runCurrent()
        assertEquals(listOf("", "xyz", "xyz"), store.refreshed)
    }

    @Test
    fun `a failure becomes the error with its reason and is reported, a new attempt clears it`() = runTest {
        val store = Store(Local(emptyList(), null))
        var broken = true
        val reported = mutableListOf<Outcome.Failure>()
        val again = MutableSharedFlow<Unit>()
        val st = shown(
            flowOf("").revalidated(
                store::source,
                { if (broken) Outcome.Failure.Server(504, "Zeitüberschreitung") else Outcome.Success(Unit) },
                again.onStart { emit(Unit) },
                report = { reported += it }
            )
        )
        runCurrent()
        assertEquals(Message.Text("Zeitüberschreitung"), st.value?.fetch?.errorMessage)
        assertEquals(1, reported.size)
        broken = false
        again.emit(Unit)
        runCurrent()
        assertEquals(Load.Data(Unit), st.value?.fetch)
    }

    @Test
    fun `without network the stored rows count, with their time`() = runTest {
        val reported = mutableListOf<Outcome.Failure>()
        val st = shown(
            flowOf("").revalidated(
                Store(Local(listOf("a"), 5L))::source,
                { Outcome.Failure.Network() },
                flowOf(Unit),
                report = { reported += it }
            )
        )
        runCurrent()
        assertEquals(listOf("a"), st.value?.local?.list)
        assertEquals(5L, st.value?.offlineState)
        assertTrue("nothing to report", reported.isEmpty())
    }

    @Test
    fun `without network and without stored rows it is an error`() = runTest {
        val reported = mutableListOf<Outcome.Failure>()
        val st = shown(
            flowOf("").revalidated(
                Store(Local(emptyList(), null))::source,
                { Outcome.Failure.Network() },
                flowOf(Unit),
                report = { reported += it }
            )
        )
        runCurrent()
        assertTrue(st.value?.fetch is Load.Failure)
        assertEquals(1, reported.size)
        assertNull(st.value?.offlineState)
    }

    @Test
    fun `returning within five seconds refreshes nothing, after a longer absence it refreshes`() = runTest {
        var refreshed = 0
        val state = flowOf(1).refreshingOn(flowOf(Unit)) { refreshed++ }.stateIn(backgroundScope, WHILE_SHOWN, 0)
        val first = backgroundScope.launch { state.collect {} }
        runCurrent()
        first.cancel()
        advanceTimeBy(4_000)
        val second = backgroundScope.launch { state.collect {} }
        runCurrent()
        assertEquals("a rotation is no new visit", 1, refreshed)
        second.cancel()
        advanceTimeBy(6_000)
        backgroundScope.launch { state.collect {} }
        runCurrent()
        assertEquals(2, refreshed)
    }

    @Test
    fun `the first value comes at once, typing waits for the pause`() = runTest {
        val typed = MutableStateFlow("Falke")
        val seen = mutableListOf<String>()
        backgroundScope.launch { typed.afterPause(350).collect { seen += it } }
        runCurrent()
        assertEquals(listOf("Falke"), seen)
        typed.value = "Ti"
        advanceTimeBy(100)
        typed.value = "Tit"
        advanceTimeBy(300)
        assertEquals(listOf("Falke"), seen)
        advanceTimeBy(100)
        assertEquals(listOf("Falke", "Tit"), seen)
    }

    @Test
    fun `a request made before observing is not lost, a new observer sees the newest once`() = runTest {
        val again = Requests()
        again.request()
        var refreshed = 0
        val first = backgroundScope.launch { again.collect { refreshed++ } }
        runCurrent()
        assertEquals("the request before observing", 1, refreshed)
        again.request()
        runCurrent()
        assertEquals(2, refreshed)
        first.cancel()
        backgroundScope.launch { again.collect { refreshed++ } }
        runCurrent()
        assertEquals("the newest once more, not every one", 3, refreshed)
    }
}
