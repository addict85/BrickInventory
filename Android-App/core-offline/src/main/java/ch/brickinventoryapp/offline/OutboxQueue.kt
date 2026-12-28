package ch.brickinventoryapp.offline

import ch.brickinventoryapp.model.domain.EntryValues
import ch.brickinventoryapp.model.local.StockKind
import ch.brickinventoryapp.model.util.catchUnlessCancelled
import ch.brickinventoryapp.offline.Outbox.DiscardedItem
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.sync.withLock

/**
 * The edits of the current area that still wait for the server: enqueuing them (and applying
 * them locally at once), how many wait, and what the server rejected. Part of the
 * [OfflineStore], because an enqueued edit must change its list under the same lock.
 */
public class OutboxQueue internal constructor(
    private val outbox: Outbox,
    private val lists: AreaLists,
    private val area: suspend () -> String?,
    private val current: Flow<String?>,
    private val planner: OutboxPlanner,
    private val keySource: () -> String,
) {
    /** What the server rejected and has not been reported yet, for the current area. */
    @OptIn(ExperimentalCoroutinesApi::class)
    public fun discarded(): Flow<List<DiscardedItem>> =
        current.flatMapLatest { areaId -> if (areaId == null) flowOf(emptyList()) else outbox.discarded(areaId) }

    /** The hint for [id] has been shown; the item may go. */
    public suspend fun acknowledgeDiscarded(id: String) {
        val areaId = area() ?: return
        outbox.acknowledgeDiscarded(areaId, id)
    }

    /** How many edits are still waiting for the server. */
    @OptIn(ExperimentalCoroutinesApi::class)
    public fun pending(): Flow<Int> = current.flatMapLatest { areaId -> if (areaId == null) flowOf(0) else outbox.count(areaId) }

    /** The waiting edits themselves, read anew whenever their number changes. */
    @OptIn(ExperimentalCoroutinesApi::class)
    public fun items(): Flow<List<OutboxItem>> = current.flatMapLatest { areaId ->
        if (areaId == null) flowOf(emptyList()) else outbox.count(areaId).map { outbox.all(areaId) }
    }

    /**
     * Is something still waiting for the current area (for [kind] or at all)?
     * Then new things must go behind it, otherwise the order tips over.
     */
    public suspend fun waiting(kind: StockKind? = null): Boolean {
        val areaId = area() ?: return false
        return if (kind == null) outbox.first(areaId) != null else outbox.all(areaId).any { it.editing.kind == kind }
    }

    /**
     * A new Idempotency-Key. It is created before the first attempt, so that a
     * direct attempt and its retry from the outbox carry the same one.
     */
    public fun newKey(): String = keySource()

    /**
     * Put an edit into the outbox and apply it locally. false if nobody
     * is signed in — then there is no place it belongs to.
     */
    public suspend fun buffer(editing: Editing, key: String = newKey()): Boolean {
        val areaId = area() ?: return false
        queued(areaId, editing) { outbox.enqueue(areaId, editing, lists.clock(), key) }
        return true
    }

    /**
     * [step] and the local effect of [editing] under the list's lock and as one step on the device, then the sending
     * is scheduled: a reader or a restart sees both or neither.
     */
    internal suspend fun queued(areaId: String, editing: Editing, step: suspend () -> Unit) {
        lists.lock(areaId, editing.kind).withLock {
            lists.stock.atomically {
                step()
                lists.applyLocked(editing.kind, editing, areaId)
            }
        }
        catchUnlessCancelled { planner.scheduleWork(userChange = true) }
    }

    /**
     * Move held [id] back into the outbox as [editing] and apply it locally, under the list's lock like [buffer]:
     * a reload between both would otherwise lay the edit over the list twice.
     */
    internal suspend fun requeue(areaId: String, id: Long, editing: Editing): Boolean {
        val queued = lists.lock(areaId, editing.kind).withLock {
            lists.stock.atomically {
                outbox.requeue(areaId, id, editing, lists.clock(), newKey())
                    .also { if (it) lists.applyLocked(editing.kind, editing, areaId) }
            }
        }
        if (queued) catchUnlessCancelled { planner.scheduleWork(userChange = true) }
        return queued
    }

    /** Trigger sending, e.g. at start, in case something is still waiting from last time. */
    public suspend fun scheduleSend(): Result<Unit> = catchUnlessCancelled { planner.scheduleWork(userChange = false) }

    /** The clock that dates every queued edit; the outbox measures an item's age on it. */
    public val now: Long get() = lists.clock()
}

/**
 * Edits on their way to the server without the queue. Each lies on the device from before its attempt on, so that a
 * process that dies during it does not lose it; beside the queue, because nothing waits yet and nobody needs a hint.
 */
public class DirectAttempts internal constructor(
    private val outbox: Outbox,
    private val lists: AreaLists,
    private val queue: OutboxQueue,
    private val area: suspend () -> String?,
) {
    @Volatile private var recovered: String? = null

    /** null if nobody is signed in. Call [arrived] or [waits] with the id when the attempt ends. */
    public suspend fun begin(editing: Editing, key: String): Long? = area()?.let { outbox.begin(it, editing, lists.clock(), key) }

    /** The server has answered [id]; nothing is left to send. */
    public suspend fun arrived(id: Long): Unit = outbox.remove(id)

    /**
     * [id] did not reach the server: it waits like an edit made without network. false if the
     * account it belongs to is no longer signed in; then it waits for that account's next sign-in.
     */
    public suspend fun waits(id: Long, editing: Editing, areaId: String): Boolean {
        if (area() != areaId) {
            recovered = null
            return false
        }
        queue.queued(areaId, editing) { outbox.waits(id) }
        return true
    }

    internal suspend fun mayHaveLeftovers(): Boolean = area().let { it != null && it != recovered }

    /**
     * Attempts that ended with the process, not with an answer: from now on they wait. Only while none runs (inside
     * `serialized`); once per account and process, since no other can be left behind.
     */
    internal suspend fun recover() {
        val areaId = area()?.takeIf { it != recovered } ?: return
        for (p in outbox.started(areaId)) {
            queue.queued(areaId, p.editing) {
                outbox.waits(p.id)
                // It may have arrived after all and lie in the list already: that one is fetched whole next time.
                if (p.editing.inList) lists.stock.rememberTags(areaId, p.editing.kind, null)
            }
        }
        recovered = areaId
    }
}

/**
 * The edits of the current area the server did not take over (conflict, refusal), oldest first, and the
 * user's decision on each. Next to the [OutboxQueue], which queues a renewed attempt.
 */
public class HeldEdits internal constructor(
    private val outbox: Outbox,
    private val queue: OutboxQueue,
    private val area: suspend () -> String?,
    private val current: Flow<String?>,
) {
    @OptIn(ExperimentalCoroutinesApi::class)
    public fun items(): Flow<List<HeldItem>> =
        current.flatMapLatest { areaId -> if (areaId == null) flowOf(emptyList()) else outbox.held(areaId) }

    /**
     * Queue a held edit once more, on the server's version where a conflict named one: a further change
     * elsewhere then collides again instead of being overwritten. A new key, because the old one would only
     * replay the refusal. false if it is gone already; the held row and the queued item are never both missing.
     */
    public suspend fun resend(id: Long): Boolean {
        val areaId = area() ?: return false
        val item = outbox.held(areaId).first().firstOrNull { it.id == id } ?: return false
        val editing = if (item.conflict) item.editing.rebased(item.server?.version) else item.editing
        return queue.requeue(areaId, id, editing)
    }

    /**
     * Hold an edit whose direct attempt met a conflict, as the outbox holds one: the user decides in the same
     * list whether the server's state or the edit applies. false if nobody is signed in.
     */
    public suspend fun holdConflict(editing: Editing, server: EntryValues?): Boolean {
        val areaId = area() ?: return false
        outbox.hold(areaId, HeldItem(0, editing, queue.now, conflict = true, server = server))
        return true
    }

    /** Sign-out without waiting: what the signed-in account has not sent or not decided goes; another account's stays. */
    public suspend fun giveUpAll() {
        area()?.let { outbox.giveUp(it) }
    }

    /** Whether edits of any account are still on the device; then the key they lie under must stay. */
    public suspend fun anyLeft(): Boolean = outbox.any()

    /** Give a held edit up; the local list shows the server's state since the conflict. */
    public suspend fun drop(id: Long): Boolean {
        val areaId = area() ?: return false
        return outbox.release(areaId, id) != null
    }
}
