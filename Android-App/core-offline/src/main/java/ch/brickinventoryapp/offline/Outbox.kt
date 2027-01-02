package ch.brickinventoryapp.offline

import ch.brickinventoryapp.model.domain.EntryValues
import ch.brickinventoryapp.model.local.StockKind
import ch.brickinventoryapp.offline.Outbox.DiscardedItem
import kotlinx.coroutines.flow.Flow

/**
 * Key prefix for an item without Idempotency-Key. Stays German: discarded and created entries
 * are stored under it, and older rows must still match.
 */
public const val STORED_ITEM_KEY_PREFIX: String = "posten-"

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
public interface Outbox : OutboxCounts, DiscardedItems, HeldItems, CreatedSets, StartedItems {
    /**
     * An edit the server rejected; [target] names it for the hint („10001-1“).
     * [unreadable]: the item could no longer be read after an update and never went out. [alreadySent]: the server
     * had taken it before and cannot repeat its answer.
     */
    public data class DiscardedItem(
        val id: String,
        val target: String,
        val message: String,
        val httpCode: Int?,
        val unreadable: Boolean = false,
        val alreadySent: Boolean = false,
    )

    /** Edits of the same [Editing.replaces] still waiting or held go: the new one carries everything they said. */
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

    /** The person signs out of [area] without waiting: its unsent and held edits go; another account's stay. */
    public suspend fun giveUp(area: String)

    /** Whether any account still has an edit here, sent or held. */
    public suspend fun any(): Boolean

    /**
     * Takes the accepted [id] out, lets later items of [follow]'s entry carry its new version and records [created],
     * as one step: dying in between would leave the followers on the old version (the server would answer the
     * device's own edit with a conflict) or forget which set the server made of the queued number.
     */
    public suspend fun accept(area: String, id: Long, follow: Rebase?, created: CreatedSet?)

    /**
     * Takes [id] out of the outbox, records [discarded] and keeps [held], as one step on the device: dying between
     * hold and remove would leave the edit held and still queued, so it went out twice. Nothing is kept of an item
     * that is gone: a newer edit took its place while it was on its way.
     */
    public suspend fun settle(area: String, id: Long, held: HeldItem?, discarded: DiscardedItem?)
}

/** Edits whose online attempt runs; no waiting items yet. */
public interface StartedItems {
    /**
     * Keep [editing] from before its online attempt on: a process that dies during it leaves the edit here instead of
     * losing it. Until [waits] or [Outbox.remove] it counts nowhere and is not sent.
     */
    public suspend fun begin(area: String, editing: Editing, now: Long, key: String): Long

    /** The edits whose online attempt never ended; only asked while none is running. */
    public suspend fun started(area: String): List<OutboxItem>

    /** The online attempt of [id] did not reach the server: from now on it is an ordinary waiting item. */
    public suspend fun waits(id: Long)
}

/** How much waits, without reading the items. */
public interface OutboxCounts {
    public fun count(area: String): Flow<Int>

    /** Items of [kind] still waiting; an item of unknown kind (written before schema 6) counts for every kind. */
    public suspend fun countOf(area: String, kind: StockKind): Int
}

/** What [Outbox.accept] recorded until the local list has taken the server's row. */
public interface CreatedSets {
    /** Sets created by an accepted item whose server row the local list has not taken yet; oldest first. */
    public suspend fun createdSets(area: String): List<CreatedSet>

    /** The local list has taken [id]'s server row (or the full reload will): forget it. */
    public suspend fun adopted(area: String, id: String)
}

/**
 * Later items of [entry] made on version [from] now carry [to]: the own edit before them went through,
 * and its new version is no change from elsewhere.
 */
public data class Rebase(val entry: String, val from: String, val to: String)

/**
 * The server created set [created] for an item queued as [requested]; [id] is the item's key. Kept on disk until
 * the local row has been replaced, so that a restart right after the send still swaps the bare local tile.
 */
public data class CreatedSet(val id: String, val requested: String, val created: String)

/**
 * Edits the server did not take over, until the user decides — even across a restart. On the device
 * the Room table `outbox_held`; they go with sign-out.
 */
public interface HeldItems {
    /** Keep an edit until the user decides; [item]'s id is assigned here. */
    public suspend fun hold(area: String, item: HeldItem)
    public fun held(area: String): Flow<List<HeldItem>>

    /** Take [id] out of the held edits; null if it is gone already or can no longer be read (then reported). */
    public suspend fun release(area: String, id: Long): HeldItem?

    /**
     * Moves held [id] back into the outbox as [editing] under [key], as one step: dying between taking it out and
     * queuing it would lose an edit that exists only on this device. false if it is gone already.
     */
    public suspend fun requeue(area: String, id: Long, editing: Editing, now: Long, key: String): Boolean
}

/**
 * An edit the server did not take over, waiting for the user. [conflict]: a newer change elsewhere,
 * [server] its state; [expired]: never answered before the server forgot its key, so only a new edit may go out;
 * otherwise a refusal ([message], [httpCode]) another attempt may overcome.
 */
public data class HeldItem(
    val id: Long,
    val editing: Editing,
    val created: Long,
    val conflict: Boolean,
    val message: String = "",
    val httpCode: Int? = null,
    val server: EntryValues? = null,
    val expired: Boolean = false,
)

/**
 * The edits the server rejected, until their hint has been shown — even across a restart.
 * Not queue items any more: on the device they lie in the stock table and go with sign-out.
 */
public interface DiscardedItems {
    public suspend fun rememberDiscarded(area: String, v: DiscardedItem)
    public fun discarded(area: String): Flow<List<DiscardedItem>>
    public suspend fun acknowledgeDiscarded(area: String, id: String)
}
