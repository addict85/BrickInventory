package ch.brickinventoryapp.state.ui

import ch.brickinventoryapp.dataapi.message.MessageChannel
import ch.brickinventoryapp.dataapi.stock.OutboxState
import ch.brickinventoryapp.dataapi.stock.OutboxState.DiscardedChange
import ch.brickinventoryapp.dataapi.stock.OutboxState.HeldChange
import ch.brickinventoryapp.dataapi.stock.OutboxState.WaitingChange
import ch.brickinventoryapp.dataapi.stock.ReconcileEvent
import ch.brickinventoryapp.dataapi.stock.StockReconciliation
import ch.brickinventoryapp.model.local.StockKind
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.resources.R
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import java.util.concurrent.atomic.AtomicBoolean
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Makes the outbox visible: the number of open changes for the bar, a hint as soon as something was stored
 * offline or the server rejected it, and the server state of the affected lists into the store once something
 * was sent — the local assumption is thereby replaced.
 */
public interface OutboxNotifier {
    /** The number of open changes; 0 until [launch] has run. */
    public val pending: StateFlow<Int>

    /** Once per process (the Application); a second call does nothing. */
    public fun launch(scope: CoroutineScope)

    /** What waits, for the list behind the outbox bar. */
    public val waiting: Flow<List<WaitingChange>>

    /** „Jetzt senden“: true if nothing is left afterwards. */
    public suspend fun sendNow(): Boolean

    /** Drop one waiting change; false if it already went out. */
    public suspend fun discard(id: Long): Boolean

    /** Edits the server did not take over, until the user decides (conflict or refusal). */
    public val held: Flow<List<HeldChange>>

    /** „Meine Änderung trotzdem übernehmen“ / „Erneut versuchen“: queue it again. */
    public suspend fun resend(id: Long): Boolean

    /** Keep the server's state and give the held edit up. */
    public suspend fun dropHeld(id: Long): Boolean
}

@Singleton
public class DefaultOutboxNotifier @Inject constructor(
    private val outbox: OutboxState,
    private val sync: StockReconciliation,
    private val messages: MessageChannel,
) : OutboxNotifier {
    private val _open = MutableStateFlow(0)
    override val pending: StateFlow<Int> = _open.asStateFlow()
    private val started = AtomicBoolean(false)

    override val waiting: Flow<List<WaitingChange>> get() = outbox.waiting()

    override suspend fun sendNow(): Boolean = outbox.sendNow()

    override suspend fun discard(id: Long): Boolean = outbox.discard(id)

    override val held: Flow<List<HeldChange>> get() = outbox.held()

    override suspend fun resend(id: Long): Boolean = outbox.resend(id)

    override suspend fun dropHeld(id: Long): Boolean = outbox.dropHeld(id)

    override fun launch(scope: CoroutineScope) {
        if (!started.compareAndSet(false, true)) return
        scope.launch {
            var before = 0
            outbox.pending().collect { n ->
                _open.value = n
                if (n > before) messages.show(Message.Quantity(R.plurals.offline_outbox, n))
                before = n
            }
        }
        scope.launch { outbox.events.collect { report(it) } }
        scope.launch { outbox.discarded().collect { l -> l.firstOrNull()?.let { reportDiscarded(it) } } }
        scope.launch { reportConflicts() }
        // Whatever is still waiting from last time goes out at startup, and what a sign-out kept at the next sign-in.
        scope.launch { outbox.signedIn().collect { outbox.scheduleLeftover() } }
    }

    private suspend fun report(e: ReconcileEvent) {
        when (e) {
            is ReconcileEvent.Sent -> e.kinds.mapNotNull { listFor(it) }.toSet().forEach { reconcileList(it) }
        }
    }

    /** Only acknowledges once the hint has had its turn and been cleared away; until then the store holds it. */
    private suspend fun reportDiscarded(v: DiscardedChange) {
        val reason = if (v.unreadable) {
            Message.Resource(R.string.offline_discarded_unreadable)
        } else {
            v.message.ifBlank { null } ?: Message.Resource(R.string.offline_discarded_without_reason)
        }
        // „Nicht übernommen“ would be wrong here: the server has the edit, only its answer is gone.
        val hint = if (v.alreadySent) {
            Message.Resource(R.string.offline_already_sent, listOf(v.target))
        } else {
            Message.Resource(R.string.offline_discarded, listOf(v.target, reason))
        }
        // A full queue drops the hint; then it waits for the next message to move up and offers it again.
        while (!messages.offer(hint)) {
            val shown = messages.message.value
            messages.message.first { it != shown }
        }
        messages.message.first { it == hint }
        messages.message.first { it != hint }
        outbox.acknowledge(v)
    }

    /**
     * A new conflict is named once; it stays in the list behind the bar until decided. What was held
     * before this start is already in the bar and is not announced again.
     */
    private suspend fun reportConflicts() {
        var seen: Long? = null
        outbox.held().collect { l ->
            val before = seen ?: l.maxOfOrNull { it.id } ?: 0L
            l.filter { it.conflict && it.id > before }.forEach {
                messages.show(Message.Resource(R.string.offline_conflict, listOf(it.target)))
            }
            seen = maxOf(before, l.maxOfOrNull { it.id } ?: 0L)
        }
    }

    /** Parts and manual parts come with one fetch; so do the figures. */
    private enum class ListKind { SETS, WANTED_LIST, PARTS, FIGURES }

    private fun listFor(kind: StockKind): ListKind? = when (kind) {
        StockKind.SETS -> ListKind.SETS
        StockKind.WANTED_LIST -> ListKind.WANTED_LIST
        StockKind.PARTS, StockKind.MANUAL_PARTS -> ListKind.PARTS
        StockKind.FIGURES, StockKind.MANUAL_FIGURES -> ListKind.FIGURES
        // Never change via the outbox, only online.
        StockKind.VOUCHERS, StockKind.PRICE_ALARMS, StockKind.STORAGE_LOCATIONS,
        StockKind.METRICS, StockKind.CATALOG_META, StockKind.VALUATION, StockKind.PARTS_VALUATION,
        StockKind.FIGURES_VALUATION, StockKind.PROFIT, StockKind.VALUE_HISTORY, StockKind.HOUSEHOLD, StockKind.HOUSEHOLD_MEMBERS -> null
    }

    private suspend fun reconcileList(l: ListKind) {
        when (l) {
            ListKind.SETS -> sync.sets()
            ListKind.WANTED_LIST -> sync.wantedList()
            ListKind.PARTS -> sync.parts()
            ListKind.FIGURES -> sync.figures()
        }
    }
}

/** Redraw the home-screen widget; the app sets it (AppModule), core-state doesn't know it. */
public fun interface WidgetKick {
    public suspend fun refresh()
}
