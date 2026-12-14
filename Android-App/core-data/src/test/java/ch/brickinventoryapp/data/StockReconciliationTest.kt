package ch.brickinventoryapp.data

import ch.brickinventoryapp.data.local.StoreStockReconciliation
import ch.brickinventoryapp.dataapi.collection.SetsRepository
import ch.brickinventoryapp.dataapi.collection.WantedRepository
import ch.brickinventoryapp.dataapi.parts.MinifigsRepository
import ch.brickinventoryapp.dataapi.parts.PartsRepository
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.EntryRequest
import ch.brickinventoryapp.model.domain.FigureEntry
import ch.brickinventoryapp.model.domain.PartEntry
import ch.brickinventoryapp.model.domain.WantedRequest
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.offline.Editing
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.coroutines.yield
import org.junit.Assert.assertEquals
import org.junit.Test
import java.lang.reflect.Proxy

/**
 * Reloading the stock after the outbox has sent, and the signals that the lists changed, on the
 * JVM: the stock is sets, parts and figures (not the watchlist), each refresh says how it went,
 * and each signal follows its own slots of the store. Runs under pitest (core-data, `data.local`).
 *
 * Counter-checks (run locally, each on its own):
 *   stock() without figures() → red “the stock reloads sets, parts and figures”
 *   partsChanged() without MANUAL_PARTS → red “each signal follows its own lists”
 */
class StockReconciliationTest {

    private val refreshed = mutableListOf<String>()

    private inline fun <reified T> repository(): T = Proxy.newProxyInstance(
        T::class.java.classLoader,
        arrayOf(T::class.java)
    ) { proxy, m, args ->
        when (m.name) {
            "toString" -> "fake ${T::class.java.simpleName}"
            "hashCode" -> System.identityHashCode(proxy)
            "equals" -> proxy === args?.get(0)
            else -> {
                refreshed += m.name
                if (m.name == "refreshWanted") Outcome.Failure.Timeout else Outcome.Success(Unit)
            }
        }
    } as T

    private val bench = OutboxBench()
    private val reconciliation = StoreStockReconciliation(
        repository<SetsRepository>(),
        repository<WantedRepository>(),
        repository<PartsRepository>(),
        repository<MinifigsRepository>(),
        bench.store
    )

    @Test
    fun `the stock reloads sets, parts and figures`() = runBlocking {
        reconciliation.stock()
        assertEquals(listOf("refreshSets", "refreshParts", "refreshMinifigs"), refreshed)
    }

    @Test
    fun `each refresh says how it went`() = runBlocking {
        assertEquals(Outcome.Success(Unit), reconciliation.sets())
        assertEquals(Outcome.Failure.Timeout, reconciliation.wantedList())
        assertEquals(Outcome.Success(Unit), reconciliation.parts())
        assertEquals(Outcome.Success(Unit), reconciliation.figures())
        assertEquals(listOf("refreshSets", "refreshWanted", "refreshParts", "refreshMinifigs"), refreshed)
    }

    @Test
    fun `each signal follows its own lists`() = runBlocking {
        val signals = mapOf(
            "sets" to reconciliation.setsChanged(),
            "parts" to reconciliation.partsChanged(),
            "figures" to reconciliation.minifigsChanged(),
            "inventory" to reconciliation.inventoryChanged(),
        )
        // The first write loads the store's serializers; the watchlist is in no signal.
        bench.store.queue.buffer(Editing.CreateWantedItem(WantedRequest("21330-1")))
        assertEquals(setOf("sets", "inventory"), fired(signals) { bench.store.queue.buffer(Editing.RecordSet(EntryRequest("10305-1"))) })
        assertEquals(setOf("parts", "inventory"), fired(signals) { bench.store.queue.buffer(Editing.RecordPart(PartEntry("3001"))) })
        assertEquals(
            setOf("figures", "inventory"),
            fired(signals) { bench.store.queue.buffer(Editing.RecordFigure(FigureEntry("sw0001"))) }
        )
        assertEquals(
            emptySet<String>(),
            fired(signals) {
                bench.store.queue.buffer(Editing.DeleteWantedItem("21330-1", Condition.NEW, null))
            }
        )
    }

    /** Which signals fire while [change] writes into the store. */
    private suspend fun fired(signals: Map<String, Flow<Unit>>, change: suspend () -> Unit): Set<String> = coroutineScope {
        val seen = mutableSetOf<String>()
        val watchers = signals.map { (name, flow) -> launch { flow.collect { seen += name } } }
        // Each signal first takes the current state, which it does not report.
        repeat(50) { yield() }
        delay(100)
        change()
        // A loaded machine (the full build) needed more than 300 ms: wait for the first signal, then a moment
        // for any that should not come.
        withTimeoutOrNull(5_000) { while (seen.isEmpty()) delay(10) }
        delay(200)
        watchers.forEach { it.cancel() }
        seen
    }
}
