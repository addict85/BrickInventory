package ch.brickinventoryapp.offline

import ch.brickinventoryapp.offline.Outbox.DiscardedItem
import kotlinx.coroutines.flow.Flow

/**
 * A waiting entry; [id] rises with every enqueue and is thus the order.
 * [key] goes along as Idempotency-Key: if an attempt arrived, only the response
 * did not, the retry has no second effect at the server.
 */
public data class OutboxItem(
    val id: Long,
    val editing: Editing,
    val created: Long,
    val attempts: Int,
    val key: String,
)

/**
 * Changes that were made but have not yet arrived at the server — per
 * area, in the order of enqueuing. On the device a Room table, so that
 * they survive a restart of the app; what the server rejected moves to [DiscardedItems].
 */
public interface Outbox : DiscardedItems {
    /**
     * An edit the server rejected; [target] names it for the hint („10001-1“).
     * [unreadable]: the item could no longer be read after an update and never went out.
     */
    public data class DiscardedItem(val id: String, val target: String, val message: String, val httpCode: Int?,
                                 val unreadable: Boolean = false)

    public fun count(area: String): Flow<Int>
    public suspend fun enqueue(area: String, editing: Editing, now: Long, key: String): Long
    /** Only readable items; reading changes nothing, unreadable ones are cleared only by [cleanUnreadable]. */
    public suspend fun all(area: String): List<OutboxItem>
    public suspend fun first(area: String): OutboxItem?

    /**
     * Report unreadable items as discarded and then remove them — never silently: they carry
     * changes that exist only on this device. Returns their number.
     */
    public suspend fun cleanUnreadable(area: String): Int
    public suspend fun remove(id: Long)
    public suspend fun attemptFailed(id: Long)
    public suspend fun empty()
}

/**
 * The edits the server rejected, until their hint has been shown — even across a restart.
 * Not queue items any more: on the device they lie in the stock table and go with sign-out.
 */
public interface DiscardedItems {
    public suspend fun rememberDiscarded(area: String, v: DiscardedItem)
    public fun discarded(area: String): Flow<List<DiscardedItem>>
    public suspend fun acknowledgeDiscarded(area: String, id: String)
}
