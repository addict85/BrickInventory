package ch.brickinventoryapp.dataapi.stock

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
    public data class DiscardedChange(val id: String, val target: String, val message: String, val httpCode: Int?,
                                   val unreadable: Boolean = false)

    public fun pending(): Flow<Int>
    public val events: Flow<ReconcileEvent>
    /** Refused items whose hint is still pending; the oldest first. */
    public fun discarded(): Flow<List<DiscardedChange>>
    /** The hint for [v] has been shown. */
    public suspend fun acknowledge(v: DiscardedChange)
    /** Schedule for sending what is still waiting from last time. */
    public suspend fun scheduleLeftover()
}
