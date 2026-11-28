package ch.brickinventoryapp.offline

import ch.brickinventoryapp.model.local.StockKind
import ch.brickinventoryapp.offline.Outbox.DiscardedItem
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.sync.withLock

/**
 * The edits of the current area that still wait for the server: enqueuing them (and applying
 * them locally at once), how many wait, and what the server rejected. Part of the
 * [OfflineStore], because an enqueued edit must change its list under the same lock.
 */
class OutboxQueue internal constructor(
    private val outbox: Outbox,
    private val lists: AreaLists,
    private val area: suspend () -> String?,
    private val current: Flow<String?>,
    private val planner: OutboxPlanner,
    private val keySource: () -> String,
) {
    /** What the server rejected and has not been reported yet, for the current area. */
    @OptIn(ExperimentalCoroutinesApi::class)
    fun discarded(): Flow<List<DiscardedItem>> =
        current.flatMapLatest { b -> if (b == null) flowOf(emptyList()) else outbox.discarded(b) }

    /** The hint for [id] has been shown; the item may go. */
    suspend fun acknowledgeDiscarded(id: String) {
        val b = area() ?: return
        outbox.acknowledgeDiscarded(b, id)
    }

    /** How many edits are still waiting for the server. */
    @OptIn(ExperimentalCoroutinesApi::class)
    fun pending(): Flow<Int> = current.flatMapLatest { b -> if (b == null) flowOf(0) else outbox.count(b) }

    /**
     * Is something still waiting for the current area (for [kind] or at all)?
     * Then new things must go behind it, otherwise the order tips over.
     */
    suspend fun waiting(kind: StockKind? = null): Boolean {
        val b = area() ?: return false
        return if (kind == null) outbox.first(b) != null else outbox.all(b).any { it.editing.kind == kind }
    }

    /**
     * A new Idempotency-Key. It is created before the first attempt, so that a
     * direct attempt and its retry from the outbox carry the same one.
     */
    fun newKey(): String = keySource()

    /**
     * Put an edit into the outbox and apply it locally. false if nobody
     * is signed in — then there is no place it belongs to.
     */
    suspend fun buffer(editing: Editing, key: String = newKey()): Boolean {
        val b = area() ?: return false
        // Enqueue and apply in one go: uebernimm() sees both or neither.
        lists.lock(b, editing.kind).withLock {
            outbox.enqueue(b, editing, lists.clock(), key)
            lists.applyLocked(editing.kind, editing, b)
        }
        runCatching { planner.plane() }
        return true
    }

    /** Trigger sending, e.g. at start, in case something is still waiting from last time. */
    fun sendPlane() = runCatching { planner.plane() }
}
