package ch.brickinventoryapp.dataapi.stock

import ch.brickinventoryapp.model.domain.EntryValues
import ch.brickinventoryapp.model.local.StockKind
import kotlinx.coroutines.flow.Flow

/** What happened during the sync — the UI reloads the affected lists. */
public sealed class ReconcileEvent {
    public data class Sent(val kinds: Set<StockKind>) : ReconcileEvent()
}

/**
 * What the UI sees of the outbox: the number of open changes and what happened
 * during sending. core-state thus knows neither store nor edits.
 */
public interface Baseline {
    /**
     * An edit the server refused. Not a transient event: it lies in the
     * store until its hint has been shown. [target] names it for the hint („10001-1“);
     * [unreadable]: no longer readable after an update, never sent.
     */
    public data class DiscardedChange(
        val id: String,
        val target: String,
        val message: String,
        val httpCode: Int?,
        val unreadable: Boolean = false
    )

    /**
     * A change still waiting for the server, for the list „Wartende Änderungen“: [what] it does
     * to [target], [amount] where it carries one (copies, a step), saved at [created] (ms).
     */
    public data class WaitingChange(val id: Long, val what: Kind, val target: String, val created: Long, val amount: Int? = null) {
        public enum class Kind { SET_ADDED, SET_QUANTITY, WANTED_ADDED, WANTED_REMOVED, PART_ADDED, PART_CHANGED,
            PART_DELETED, FIGURE_ADDED, FIGURE_CHANGED, FIGURE_DELETED }
    }

    /**
     * An edit the server did not take over and that waits for a decision: [conflict] — the entry changed
     * elsewhere since it was edited here ([server] its state now, [mine] what this edit sets); otherwise a
     * refusal ([message], [httpCode]) another attempt may overcome.
     */
    public data class HeldChange(
        val id: Long,
        val what: WaitingChange.Kind,
        val target: String,
        val created: Long,
        val conflict: Boolean,
        val mine: EntryValues,
        val server: EntryValues? = null,
        val message: String = "",
        val httpCode: Int? = null,
        /** Older than the server keeps its key: it went out never or unanswered; „Erneut versuchen“ sends it as new. */
        val expired: Boolean = false,
    )

    public fun pending(): Flow<Int>

    /** Held edits, oldest first; they stay until [resend] or [dropHeld]. */
    public fun held(): Flow<List<HeldChange>>

    /** Queue a held edit again („Meine Änderung trotzdem übernehmen“, „Erneut versuchen“); false if gone. */
    public suspend fun resend(id: Long): Boolean

    /** Give a held edit up; the server's state stays. */
    public suspend fun dropHeld(id: Long): Boolean

    /** The waiting changes in the order they will be sent. */
    public fun waiting(): Flow<List<WaitingChange>>

    /**
     * Drop a waiting change before it is sent. false if it is no longer waiting (sent meanwhile).
     * Like a refused change, the local list keeps it until the server state is fetched again.
     */
    public suspend fun discard(id: Long): Boolean
    public val events: Flow<ReconcileEvent>

    /** Refused items whose hint is still pending; the oldest first. */
    public fun discarded(): Flow<List<DiscardedChange>>

    /** The hint for [v] has been shown. */
    public suspend fun acknowledge(v: DiscardedChange)

    /** Schedule for sending what is still waiting from last time. */
    public suspend fun scheduleLeftover()
}
