package ch.brickinventoryapp.datasync

import ch.brickinventoryapp.core.datasync.BuildConfig
import ch.brickinventoryapp.data.repository.SendOutcome
import ch.brickinventoryapp.dataapi.stock.OutboxState
import ch.brickinventoryapp.dataapi.stock.OutboxState.DiscardedChange
import ch.brickinventoryapp.dataapi.stock.OutboxState.HeldChange
import ch.brickinventoryapp.dataapi.stock.OutboxState.WaitingChange
import ch.brickinventoryapp.dataapi.stock.ReconcileEvent
import ch.brickinventoryapp.model.domain.EntryValues
import ch.brickinventoryapp.model.local.StockKind
import ch.brickinventoryapp.offline.CreatedSet
import ch.brickinventoryapp.offline.Editing
import ch.brickinventoryapp.offline.HeldItem
import ch.brickinventoryapp.offline.OfflineStore
import ch.brickinventoryapp.offline.Outbox
import ch.brickinventoryapp.offline.Outbox.DiscardedItem
import ch.brickinventoryapp.offline.OutboxItem
import ch.brickinventoryapp.offline.Rebase
import ch.brickinventoryapp.offline.STORED_ITEM_KEY_PREFIX
import ch.brickinventoryapp.offline.accepted
import ch.brickinventoryapp.offline.recoverAttempts
import ch.brickinventoryapp.offline.unaccepted
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.util.concurrent.TimeUnit
import javax.inject.Inject
import javax.inject.Singleton

internal interface EditingSender {
    /**
     * A sender for the session that applies now. Taken before the account is compared: a sign-out or account switch
     * after the comparison then stops the request instead of sending the edit under the next account.
     */
    fun forThisSession(): EditingSender = this

    /** [key] goes along as Idempotency-Key; it is the same on every retry. */
    suspend fun send(b: Editing, key: String): SendOutcome

    /** After the item that created [set] has left the outbox: bring the set's server row into the store. */
    suspend fun adopt(set: CreatedSet, area: String)

    /**
     * Several edits in one request, one answer each in the same order; null when the server has no batch route
     * (an older server), then they go one by one.
     */
    suspend fun sendBatch(items: List<Pair<Editing, String>>): List<SendOutcome>? = null

    /**
     * After [b] was accepted: bring what the server changed into its row (its version, the set's row). True when
     * the row now matches the server; false asks for the list to be reloaded.
     */
    suspend fun adoptAccepted(b: Editing, accepted: SendOutcome.Accepted, area: String): Boolean = false
}

internal enum class ReconcileOutcome {
    DONE, LATER, NOT_SIGNED_IN;

    /**
     * Should the worker try again later? Not without sign-in, unless
     * the device is locked: then the token has merely not been read yet (readToken).
     */
    fun again(deviceLocked: Boolean): Boolean = when (this) {
        LATER -> true
        DONE -> false
        NOT_SIGNED_IN -> deviceLocked
    }
}

/**
 * Sends the outbox in order per entry ([orderKey]): an item leaves the outbox only when the server has accepted or
 * refused it; on „later“ it stays and the items of the same entry behind it wait, while edits of other entries go
 * on. The first waiting item of each entry goes out together in one batch request where the server offers it.
 * [running] keeps a second run (worker and app at once) from sending the same item once more; [lock] guards only the
 * outbox steps, never a network call, so „Verwerfen“ and „Erneut versuchen“ answer at once even while a send runs.
 */
@Singleton
internal class Reconcile @Inject constructor(
    private val store: OfflineStore,
    private val outbox: Outbox,
    private val sender: EditingSender,
) : OutboxState {
    private val running = Mutex()
    private val lock = Mutex()

    /** The items a run is sending right now; read and written under [lock]. */
    private var inFlight: Set<Long> = emptySet()
    private val _events = MutableSharedFlow<ReconcileEvent>(extraBufferCapacity = 16)
    override val events: SharedFlow<ReconcileEvent> = _events.asSharedFlow()

    override fun pending(): Flow<Int> = store.queue.pending()

    override fun discarded(): Flow<List<DiscardedChange>> = store.queue.discarded().map { l ->
        l.map { DiscardedChange(it.id, it.target, it.message, it.httpCode, it.unreadable, it.alreadySent) }
    }

    override suspend fun acknowledge(v: DiscardedChange): Unit = store.queue.acknowledgeDiscarded(v.id)

    override fun waiting(): Flow<List<WaitingChange>> = store.queue.items().map { l -> l.map { it.waiting() } }

    override fun held(): Flow<List<HeldChange>> = store.held.items().map { l -> l.map { it.change() } }

    // Under the outbox lock like [discard]: a run must not pick the re-queued item half written.
    override suspend fun resend(id: Long): Boolean = lock.withLock { store.held.resend(id) }

    // Under the outbox lock like [resend] and [discard]: a decision on an item takes its turn with the run's steps.
    override suspend fun dropHeld(id: Long): Boolean = lock.withLock { store.held.drop(id) }

    /**
     * An item that is going out right now is either sent or gone, never both: that one answers false at once
     * instead of waiting for the server. The local list still carries the edit; the reload restores the server state.
     */
    override suspend fun discard(id: Long): Boolean = lock.withLock {
        if (id in inFlight) return@withLock false
        val area = store.area() ?: return@withLock false
        val item = outbox.all(area).firstOrNull { it.id == id } ?: return@withLock false
        store.unaccepted(area, item.editing.kind) { outbox.remove(id) }
        _events.tryEmit(ReconcileEvent.Sent(setOf(item.editing.kind)))
        true
    }

    // The rows first: on a locked device that fails at once, while the flow would wait for unlocking.
    override suspend fun unsent(): Int {
        val area = store.area() ?: return 0
        return outbox.all(area).size + outbox.held(area).first().size
    }

    override fun signedIn(): Flow<Unit> = store.signIns

    override suspend fun giveUpUnsent(): Unit = lock.withLock { store.held.giveUpAll() }

    override suspend fun scheduleLeftover() {
        store.recoverAttempts()
        if (store.queue.waiting()) store.queue.scheduleSend()
    }

    /**
     * Sends right away instead of waiting for the scheduled run and its backoff; true if nothing is left. The attempt
     * is the person's, not the schedule's: tapping during an outage must not use up the items' [MAX_ATTEMPTS].
     */
    override suspend fun sendNow(): Boolean {
        val outcome = send(counted = false)
        if (outcome == ReconcileOutcome.LATER) store.queue.scheduleSend()
        return outcome == ReconcileOutcome.DONE
    }

    /** [counted]: whether a „later“ counts as one of the items' attempts; the first run of a job does not, its retries do. */
    suspend fun send(counted: Boolean = true): ReconcileOutcome = running.withLock {
        // The session before the account: were it the other way round, a switch in between would ask in the new one's name.
        val current = sender.forThisSession()
        val area = store.area() ?: return@withLock ReconcileOutcome.NOT_SIGNED_IN
        store.recoverAttempts()
        val affected = mutableSetOf<StockKind>()
        // Before sending: what can no longer be read is reported instead of skipped; its list no longer
        // matches the server's, whichever list it was.
        lock.withLock { if (outbox.cleanUnreadable(area) > 0) OUTBOX_KINDS.forEach { store.tags.forget(it, area) } }
        // A run that died after an accept left its created sets on disk: their tiles are swapped now.
        adoptCreated(area, current)
        try {
            sendAll(area, RunState(counted, current), affected)
        } finally {
            lock.withLock { inFlight = emptySet() }
            if (affected.isNotEmpty()) _events.tryEmit(ReconcileEvent.Sent(affected))
        }
    }

    /** The first waiting item of every entry not [blocked] in this run, in the outbox's order. */
    private suspend fun heads(area: String, blocked: Set<String>): List<OutboxItem> = lock.withLock {
        val seen = mutableSetOf<String>()
        outbox.all(area).filter { seen.add(it.orderKey()) && it.orderKey() !in blocked }
            .also { l -> inFlight = l.mapTo(mutableSetOf()) { it.id } }
    }

    private suspend fun sendAll(area: String, run: RunState, affected: MutableSet<StockKind>): ReconcileOutcome {
        while (true) {
            // Before every send, and after the session was taken: an account switch in between ends the run here,
            // a later one refuses the request (ServerGuard, SessionBound).
            run.sender = sender.forThisSession()
            if (store.area() != area) return ReconcileOutcome.NOT_SIGNED_IN
            val heads = heads(area, run.blocked)
            if (heads.isEmpty()) return if (run.blocked.isEmpty()) ReconcileOutcome.DONE else ReconcileOutcome.LATER
            if (!round(area, heads, run, affected)) return ReconcileOutcome.LATER
        }
    }

    /**
     * One request (a batch, or one item where the server has none) for the [heads]; false when the run should end.
     * Age counts in time, not attempts: a locked device or a dead network retries without counting, yet the server
     * forgets the key after keyExpiryHours all the same, so an item too old is held instead of sent.
     */
    private suspend fun round(area: String, heads: List<OutboxItem>, run: RunState, affected: MutableSet<StockKind>): Boolean {
        val (old, fresh) = heads.partition { store.queue.now - it.created >= SEND_WINDOW_MS }
        for (p in old) {
            // Sent now, a lost first answer would make it act twice; the user decides whether it goes out as a new edit.
            val held = HeldItem(0, p.editing, p.created, conflict = false, expired = true)
            lock.withLock { refused(area, p, held, null, affected) }
            reportFinished(area, p.editing.kind, affected)
        }
        if (fresh.isEmpty()) return true
        val group = fresh.inOneBatch()
        val batched = if (run.batch && group.size > 1) run.sender.sendBatch(group.map { it.editing to it.key }) else null
        val sent = if (batched != null) group else group.take(1)
        if (batched == null) {
            run.batch = run.batch && group.size == 1
            // Only the item that goes out alone stays in flight; the other heads may be discarded meanwhile.
            lock.withLock { inFlight = sent.mapTo(mutableSetOf()) { it.id } }
        }
        val answers = batched ?: listOf(run.sender.send(sent.single().editing, sent.single().key))
        for ((p, e) in sent.zip(answers)) answered(area, p, e, run, affected)
        return run.goesOn(answers, batched != null)
    }

    /** One verdict: settled in the outbox; „later“ blocks the entry; accepted, the row takes over what the server changed. */
    private suspend fun answered(area: String, p: OutboxItem, e: SendOutcome, run: RunState, affected: MutableSet<StockKind>) {
        if (lock.withLock { settle(area, p, e, run, affected) }) {
            run.blocked += p.orderKey()
            return
        }
        // Only where the row cannot take it over, the list reloads — whole: a refresh since the server booked the
        // edit may have laid it over a list that held it already, and „unchanged“ would keep it counted twice.
        if (e is SendOutcome.Accepted) {
            if (e.createdSet != null) adoptCreated(area, run.sender)
            if (!run.sender.adoptAccepted(p.editing, e, area)) store.unconfirmed(area, p, affected)
        }
        reportFinished(area, p.editing.kind, affected)
    }

    /** Applies the server's verdict on [p] to the outbox; true if it stays in front for a later run. */
    private suspend fun settle(area: String, p: OutboxItem, e: SendOutcome, run: RunState, affected: MutableSet<StockKind>): Boolean {
        when (e) {
            // The row is brought up to date after the lock (accepted()), since that may ask the server.
            is SendOutcome.Accepted -> store.accepted(area, p.editing.kind) {
                outbox.accept(area, p.id, p.followers(e.version), p.created(e.createdSet))
            }
            // The reload shows the server's state beside the held edit.
            is SendOutcome.Conflict ->
                refused(area, p, HeldItem(0, p.editing, p.created, conflict = true, server = e.server), null, affected)
            is SendOutcome.Rejected -> discard(area, p, e, affected)
            SendOutcome.Later -> {
                if (!run.counted) return true
                if (p.attempts + 1 < MAX_ATTEMPTS) {
                    outbox.attemptFailed(p.id)
                    return true
                }
                discard(area, p, SendOutcome.Rejected("", null), affected)
            }
        }
        return false
    }

    /**
     * Once the last waiting item of [kind] went out, its list reloads now rather than after the whole run:
     * a long outbox otherwise keeps every list on its local assumption until the end.
     */
    private suspend fun reportFinished(area: String, kind: StockKind, affected: MutableSet<StockKind>) {
        if (kind !in affected || outbox.countOf(area, kind) > 0) return
        affected -= kind
        _events.tryEmit(ReconcileEvent.Sent(setOf(kind)))
    }

    /** Forgotten only once adopted: dying during the fetch leaves it for the next run. */
    private suspend fun adoptCreated(area: String, sender: EditingSender) {
        for (set in outbox.createdSets(area)) {
            sender.adopt(set, area)
            outbox.adopted(area, set.id)
        }
    }

    private suspend fun discard(area: String, p: OutboxItem, e: SendOutcome.Rejected, affected: MutableSet<StockKind>) {
        // Hint, held edit and removal in one step: no death in between loses the hint or sends the edit twice.
        val hint = DiscardedItem(p.itemKey(), p.editing.target, e.message, e.httpCode, alreadySent = e.alreadySent)
        // A refusal that may pass later (rights, a lock, never judged) waits for „Erneut versuchen“; not an edit the
        // server has already taken, which would then count twice.
        val mayPass = !e.alreadySent && (e.httpCode == null || e.httpCode in RETRYABLE)
        val held = HeldItem(0, p.editing, p.created, conflict = false, e.message, e.httpCode).takeIf { mayPass }
        refused(area, p, held, hint, affected)
    }

    /** [p] leaves the outbox untaken, in one step with its list's tags; the list, which still shows it, then reloads. */
    private suspend fun refused(
        area: String,
        p: OutboxItem,
        held: HeldItem?,
        hint: DiscardedItem?,
        affected: MutableSet<StockKind>,
    ) {
        store.unaccepted(area, p.editing.kind) { outbox.settle(area, p.id, held, hint) }
        if (p.editing.inList) affected += p.editing.kind
    }

    companion object {
        /** With WorkManager's backoff about 58 h; the server keeps keys longer (OutboxRetryWindowTest). */
        const val MAX_ATTEMPTS: Int = 20

        /** Hours before the server's key expiry (shared/idempotency.json) after which nothing is sent: clock skew, a slow send. */
        const val SAFETY_HOURS: Int = 6

        /** How long an item may go out under its first key; older ones are held. */
        val SEND_WINDOW_MS: Long = TimeUnit.HOURS.toMillis((BuildConfig.IDEMPOTENCY_KEY_EXPIRY_HOURS - SAFETY_HOURS).toLong())

        /** Refusals another attempt may overcome: no right yet, an entry gone that comes back from the trash, a lock. */
        private val RETRYABLE = setOf(403, 404, 409, 423)

        /** The server's limit for one batch (OutboxBatchRequest in src/contract/inventory.ts). */
        const val MAX_BATCH: Int = 50

        /** Single sends: two „later“ of different entries in a row end the run instead of trying every entry. */
        const val STOP_AFTER_LATER: Int = 2

        /** The lists the outbox changes. */
        private val OUTBOX_KINDS = listOf(StockKind.SETS, StockKind.WANTED_LIST, StockKind.MANUAL_PARTS, StockKind.MANUAL_FIGURES)
    }
}

/** Queued edits of the same entry were made on the version this one replaced, not on a foreign change. */
private fun OutboxItem.followers(version: String?): Rebase? {
    val entry = editing.entryKey ?: return null
    val from = editing.base ?: return null
    val to = version ?: return null
    return Rebase(entry, from, to)
}

private fun OutboxItem.created(number: String?): CreatedSet? {
    val record = editing as? Editing.RecordSet ?: return null
    return number?.let { CreatedSet(itemKey(), record.request.setNumber, it) }
}

private fun OutboxItem.itemKey() = key.ifBlank { "$STORED_ITEM_KEY_PREFIX$id" }

private fun OutboxItem.waiting(): WaitingChange {
    val (what, amount) = editing.kindAndAmount()
    return WaitingChange(id, what, editing.target, created, amount)
}

private fun HeldItem.change(): HeldChange =
    HeldChange(id, editing.kindAndAmount().first, editing.target, created, conflict, editing.values(), server, message, httpCode, expired)

/** What the edit sets, for the comparison with the server's state. */
private fun Editing.values(): EntryValues = when (this) {
    is Editing.EditPart -> EntryValues(change.quantity)
    is Editing.EditFigure -> EntryValues(change.quantity)
    is Editing.DeletePart, is Editing.DeleteFigure, is Editing.DeleteWantedItem -> EntryValues(deleted = true)
    else -> EntryValues(quantity = kindAndAmount().second)
}

private fun Editing.kindAndAmount(): Pair<WaitingChange.Kind, Int?> {
    return when (val e = this) {
        is Editing.RecordSet -> WaitingChange.Kind.SET_ADDED to e.request.quantity
        is Editing.SetQuantity -> WaitingChange.Kind.SET_QUANTITY to e.step
        is Editing.SetMissing -> WaitingChange.Kind.SET_MISSING to e.missing.total
        is Editing.CreateWantedItem -> WaitingChange.Kind.WANTED_ADDED to null
        is Editing.DeleteWantedItem -> WaitingChange.Kind.WANTED_REMOVED to null
        is Editing.RecordPart -> WaitingChange.Kind.PART_ADDED to e.entry.quantity
        is Editing.EditPart -> WaitingChange.Kind.PART_CHANGED to null
        is Editing.DeletePart -> WaitingChange.Kind.PART_DELETED to null
        is Editing.RecordFigure -> WaitingChange.Kind.FIGURE_ADDED to e.entry.quantity
        is Editing.EditFigure -> WaitingChange.Kind.FIGURE_CHANGED to null
        is Editing.DeleteFigure -> WaitingChange.Kind.FIGURE_DELETED to null
    }
}
