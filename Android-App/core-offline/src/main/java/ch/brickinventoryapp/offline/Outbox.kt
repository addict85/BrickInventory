package ch.brickinventoryapp.offline

import ch.brickinventoryapp.offline.Outbox.DiscardedItem
import kotlinx.coroutines.flow.Flow

/**
 * A waiting entry; [id] rises with every enqueue and is thus the order.
 * [key] goes along as Idempotency-Key: if an attempt arrived, only the response
 * did not, the retry has no second effect at the server.
 */
data class OutboxItem(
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
interface Outbox : DiscardedItems {
    /**
     * An edit the server rejected; [target] names it for the hint („10001-1“).
     * [unreadable]: the item could no longer be read after an update and never went out.
     */
    data class DiscardedItem(val id: String, val target: String, val message: String, val httpCode: Int?,
                                 val unreadable: Boolean = false)

    fun count(area: String): Flow<Int>
    suspend fun enqueue(area: String, editing: Editing, now: Long, key: String): Long
    /** Only readable items; reading changes nothing, unreadable ones are cleared only by [cleanUnreadable]. */
    suspend fun all(area: String): List<OutboxItem>
    suspend fun first(area: String): OutboxItem?

    /**
     * Report unreadable items as discarded and then remove them — never silently: they carry
     * changes that exist only on this device. Returns their number.
     */
    suspend fun cleanUnreadable(area: String): Int
    suspend fun remove(id: Long)
    suspend fun attemptFailed(id: Long)
    suspend fun empty()
}

/**
 * The edits the server rejected, until their hint has been shown — even across a restart.
 * Not queue items any more: on the device they lie in the stock table and go with sign-out.
 */
internal interface DiscardedItems {
    suspend fun rememberDiscarded(area: String, v: DiscardedItem)
    fun discarded(area: String): Flow<List<DiscardedItem>>
    suspend fun acknowledgeDiscarded(area: String, id: String)
}
