package ch.brickinventoryapp.data.local

import ch.brickinventoryapp.contract.GenericResponse
import ch.brickinventoryapp.contract.UpdateQuantityRequest
import ch.brickinventoryapp.core.data.BuildConfig
import ch.brickinventoryapp.data.api.MinifigsApi
import ch.brickinventoryapp.data.api.PartsApi
import ch.brickinventoryapp.data.api.SetsApi
import ch.brickinventoryapp.data.collection.adoptGalleryRow
import ch.brickinventoryapp.data.collection.galleryRow
import ch.brickinventoryapp.data.repository.safeCall
import ch.brickinventoryapp.dataapi.stock.Baseline
import ch.brickinventoryapp.dataapi.stock.Baseline.DiscardedChange
import ch.brickinventoryapp.dataapi.stock.Baseline.HeldChange
import ch.brickinventoryapp.dataapi.stock.Baseline.WaitingChange
import ch.brickinventoryapp.dataapi.stock.ReconcileEvent
import ch.brickinventoryapp.model.domain.EntryValues
import ch.brickinventoryapp.model.local.StockKind
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.offline.CreatedSet
import ch.brickinventoryapp.offline.Editing
import ch.brickinventoryapp.offline.HeldItem
import ch.brickinventoryapp.offline.OfflineStore
import ch.brickinventoryapp.offline.Outbox
import ch.brickinventoryapp.offline.Outbox.DiscardedItem
import ch.brickinventoryapp.offline.OutboxItem
import ch.brickinventoryapp.offline.Rebase
import ch.brickinventoryapp.offline.STORED_ITEM_KEY_PREFIX
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.Json
import java.util.concurrent.TimeUnit
import javax.inject.Inject
import javax.inject.Singleton

/** What the server said about an edit. */
internal sealed class SendOutcome {
    /** Arrived; [version] is the entry's version afterwards, [createdSet] the set number the server created. */
    data class Accepted(val version: String? = null, val createdSet: String? = null) : SendOutcome()

    /** The server refuses (4xx): retrying changes nothing, the edit is discarded. */
    data class Rejected(val message: String, val httpCode: Int?) : SendOutcome()

    /** Unreachable, timeout, 5xx, session expired: once more later. */
    data object Later : SendOutcome()

    /** 409 edit_conflict: the entry changed elsewhere since [Editing.base]; [server] its state now. */
    data class Conflict(val server: EntryValues?) : SendOutcome()
}

internal interface EditingSender {
    /** [key] goes along as Idempotency-Key; it is the same on every retry. */
    suspend fun send(b: Editing, key: String): SendOutcome

    /** After the item that created [set] has left the outbox: bring the set's server row into the store. */
    suspend fun adopt(set: CreatedSet, area: String)
}

/**
 * Classifies a response. 401, 408 and 429 are 4xx but no verdict on the
 * edit — after signing in again or some waiting it succeeds. A 2xx
 * without a body has arrived.
 */
internal fun classify(r: Outcome<*>): SendOutcome = when (r) {
    is Outcome.Success -> SendOutcome.Accepted()
    is Outcome.Failure -> classifyError(r)
}

/** When deleting, „does not exist (any more)“ is the goal: a 404 has arrived, not been refused. */
internal fun deleteClassify(r: Outcome<*>): SendOutcome =
    if (r is Outcome.Failure.Server && r.status == 404) SendOutcome.Accepted() else classify(r)

// Without an HTTP status the server has not judged (network, break, exception): once more later.
private fun classifyError(r: Outcome.Failure): SendOutcome = when (r) {
    is Outcome.Failure.EmptyResponse -> SendOutcome.Accepted()
    is Outcome.Failure.Server ->
        if (r.status in 400..499 && r.status !in setOf(401, 408, 429)) {
            SendOutcome.Rejected(r.message, r.status)
        } else {
            SendOutcome.Later
        }
    is Outcome.Failure.Refusal -> SendOutcome.Rejected(r.message, null)
    is Outcome.Failure.Rejected, is Outcome.Failure.Network, Outcome.Failure.Timeout,
    Outcome.Failure.Cancelled, Outcome.Failure.Plaintext, is Outcome.Failure.Unknown -> SendOutcome.Later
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
 * Sends the outbox in order. An item leaves the outbox only when the server has accepted or refused it; on
 * „later“ it stays in front and everything behind it waits, so that the order holds. [running] keeps a second
 * run (worker and app at once) from sending the same item once more; [lock] guards only the outbox steps, never a
 * network call, so „Verwerfen“ and „Erneut versuchen“ answer at once even while a slow send is under way.
 */
@Singleton
internal class Reconcile @Inject constructor(
    private val store: OfflineStore,
    private val outbox: Outbox,
    private val sender: EditingSender,
) : Baseline {
    private val running = Mutex()
    private val lock = Mutex()

    /** The item a run is sending right now; read and written under [lock]. */
    private var inFlight: Long? = null
    private val _events = MutableSharedFlow<ReconcileEvent>(extraBufferCapacity = 16)
    override val events: SharedFlow<ReconcileEvent> = _events.asSharedFlow()

    override fun pending(): Flow<Int> = store.queue.pending()

    override fun discarded(): Flow<List<DiscardedChange>> = store.queue.discarded().map { l ->
        l.map { DiscardedChange(it.id, it.target, it.message, it.httpCode, it.unreadable) }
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
        if (id == inFlight) return@withLock false
        val area = store.area() ?: return@withLock false
        val item = outbox.all(area).firstOrNull { it.id == id } ?: return@withLock false
        outbox.remove(id)
        _events.tryEmit(ReconcileEvent.Sent(setOf(item.editing.kind)))
        true
    }

    override suspend fun scheduleLeftover() {
        if (store.queue.waiting()) store.queue.scheduleSend()
    }

    suspend fun send(): ReconcileOutcome = running.withLock {
        val area = store.area() ?: return@withLock ReconcileOutcome.NOT_SIGNED_IN
        val affected = mutableSetOf<StockKind>()
        // Before sending: what can no longer be read is reported instead of skipped.
        lock.withLock { outbox.cleanUnreadable(area) }
        // A run that died after an accept left its created sets on disk: their tiles are swapped now.
        adoptCreated(area)
        try {
            jobRun(area, affected)
        } finally {
            lock.withLock { inFlight = null }
            if (affected.isNotEmpty()) _events.tryEmit(ReconcileEvent.Sent(affected))
        }
    }

    private suspend fun next(area: String): OutboxItem? = lock.withLock { outbox.first(area).also { inFlight = it?.id } }

    private suspend fun jobRun(area: String, affected: MutableSet<StockKind>): ReconcileOutcome {
        var p = next(area)
        while (p != null) {
            // Immediately before every send: the guard attaches the token that applies
            // NOW. After an account switch the item would otherwise go out under a foreign account.
            if (store.area() != area) return ReconcileOutcome.NOT_SIGNED_IN
            if (tooOld(p)) {
                lock.withLock { holdTooOld(area, p, affected) }
                reportFinished(area, p.editing.kind, affected)
                p = next(area)
                continue
            }
            val e = sender.send(p.editing, p.key)
            val later = lock.withLock { settle(area, p, e, affected) }
            if (later) return ReconcileOutcome.LATER
            if (e is SendOutcome.Accepted && e.createdSet != null) adoptCreated(area)
            reportFinished(area, p.editing.kind, affected)
            p = next(area)
        }
        return ReconcileOutcome.DONE
    }

    /**
     * Counted in time, not attempts: a locked device or a dead network retries without counting, yet the server forgets
     * the key after keyExpiryHours all the same. Measured on the store's clock, the one that dated [OutboxItem.created].
     */
    private fun tooOld(p: OutboxItem): Boolean = store.queue.now() - p.created >= SEND_WINDOW_MS

    /** Sent now, a lost first answer would make it act twice; the user decides whether it goes out as a new edit. */
    private suspend fun holdTooOld(area: String, p: OutboxItem, affected: MutableSet<StockKind>) {
        outbox.settle(area, p.id, HeldItem(0, p.editing, p.created, conflict = false, expired = true), null)
        affected += p.editing.kind
    }

    /** Applies the server's verdict on [p] to the outbox; true if it stays in front for a later run. */
    private suspend fun settle(area: String, p: OutboxItem, e: SendOutcome, affected: MutableSet<StockKind>): Boolean {
        when (e) {
            is SendOutcome.Accepted -> {
                outbox.accept(area, p.id, p.followers(e.version), p.created(e.createdSet))
                affected += p.editing.kind
            }
            is SendOutcome.Conflict -> {
                // Held and removed in one step, as with a discard; the reload shows the server's state.
                outbox.settle(area, p.id, HeldItem(0, p.editing, p.created, conflict = true, server = e.server), null)
                affected += p.editing.kind
            }
            is SendOutcome.Rejected -> discard(area, p, e.message, e.httpCode, affected)
            SendOutcome.Later -> {
                if (p.attempts + 1 < MAX_ATTEMPTS) {
                    outbox.attemptFailed(p.id)
                    return true
                }
                discard(area, p, "", null, affected)
            }
        }
        return false
    }

    /**
     * Once the last waiting item of [kind] went out, its list reloads now rather than after the whole run:
     * a long outbox otherwise keeps every list on its local assumption until the end.
     */
    private suspend fun reportFinished(area: String, kind: StockKind, affected: MutableSet<StockKind>) {
        if (kind !in affected || outbox.all(area).any { it.editing.kind == kind }) return
        affected -= kind
        _events.tryEmit(ReconcileEvent.Sent(setOf(kind)))
    }

    /** Forgotten only once adopted: dying during the fetch leaves it for the next run. */
    private suspend fun adoptCreated(area: String) {
        for (set in outbox.createdSets(area)) {
            sender.adopt(set, area)
            outbox.adopted(area, set.id)
        }
    }

    private suspend fun discard(area: String, p: OutboxItem, message: String, code: Int?, affected: MutableSet<StockKind>) {
        // Hint, held edit and removal in one step: no death in between loses the hint or sends the edit twice.
        val hint = DiscardedItem(p.itemKey(), p.editing.target, message, code)
        // A refusal that may pass later (rights, a lock, never judged) waits for „Erneut versuchen“.
        val held = HeldItem(0, p.editing, p.created, conflict = false, message, code).takeIf { code == null || code in RETRYABLE }
        outbox.settle(area, p.id, held, hint)
        // The local list still carries the edit; reloading restores the server state.
        affected += p.editing.kind
    }

    companion object {
        /** With WorkManager's backoff about 58 h; the server keeps keys longer (OutboxRetryWindowTest). */
        const val MAX_ATTEMPTS: Int = 20

        /** Hours before the server's key expiry (shared/idempotency.json) after which nothing is sent: clock skew, a slow send. */
        const val SAFETY_HOURS: Int = 6

        /** How long an item may go out under its first key; older ones are held. */
        val SEND_WINDOW_MS: Long = TimeUnit.HOURS.toMillis((BuildConfig.IDEMPOTENCY_KEY_EXPIRY_HOURS - SAFETY_HOURS).toLong())

        /** Refusals another attempt may overcome: no right yet, a conflict other than an edit's, a lock. */
        private val RETRYABLE = setOf(403, 409, 423)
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
    return number?.let { CreatedSet(itemKey(), record.wish.setNumber, it) }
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
    is Editing.EditPart -> EntryValues(change.quantity, change.unitPrice, change.condition)
    is Editing.EditFigure -> EntryValues(change.quantity, change.unitPrice, change.condition, change.blNumber)
    is Editing.DeletePart, is Editing.DeleteFigure, is Editing.DeleteWantedItem -> EntryValues(deleted = true)
    else -> EntryValues(quantity = kindAndAmount().second)
}

private fun Editing.kindAndAmount(): Pair<WaitingChange.Kind, Int?> {
    return when (val e = this) {
        is Editing.RecordSet -> WaitingChange.Kind.SET_ADDED to e.wish.quantity
        is Editing.SetQuantity -> WaitingChange.Kind.SET_QUANTITY to e.step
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

/** Sends an edit with the request that would have gone online (the same mapping), including its key. */
internal class ServerSender @Inject constructor(
    private val sets: SetsApi,
    private val parts: PartsApi,
    private val figures: MinifigsApi,
    private val store: OfflineStore,
    private val json: Json,
) : EditingSender {
    /** An accepted edit carries the entry's new version, so Reconcile can move the edits queued behind it. */
    private fun Pair<SendOutcome, Outcome<GenericResponse>>.withVersion(): SendOutcome {
        val (sent, r) = this
        val version = (r as? Outcome.Success)?.data?.version?.ifBlank { null }
        return if (sent is SendOutcome.Accepted && version != null) sent.copy(version = version) else sent
    }

    /**
     * A set added offline has only its number and quantity locally; the full gallery reload after
     * the send takes seconds. Its server row carries name and image at once.
     */
    override suspend fun adopt(set: CreatedSet, area: String) {
        sets.galleryRow(set.created)?.let { store.adoptGalleryRow(it, area, replaces = set.requested) }
    }

    override suspend fun send(b: Editing, key: String): SendOutcome = when (b) {
        is Editing.SetQuantity -> classify(
            safeCall {
                sets.updateSetQuantity(b.setNumber, UpdateQuantityRequest(quantityDelta = b.step), key)
            }
        )
        is Editing.RecordSet -> safeCall { sets.addSet(b.wish.asRequest(), key) }.let { r ->
            val sent = classify(r)
            val number = (r as? Outcome.Success)?.data?.takeIf { it.success }?.setNumber?.ifBlank { null }
            if (sent is SendOutcome.Accepted && number != null) sent.copy(createdSet = number) else sent
        }
        is Editing.CreateWantedItem -> classify(safeCall { sets.createWantedItem(b.wish.asRequest(), key) })
        is Editing.DeleteWantedItem -> deleteClassify(
            safeCall {
                sets.deleteWantedItem(b.setNumber, b.condition.identifier, b.owner, key)
            }
        )
        is Editing.RecordPart -> classify(safeCall { parts.addPart(b.entry.asRequest(), key) })
        is Editing.EditPart -> json.withPrecondition(Json::partConflict, ::classify) {
            parts.updatePart(b.partNumber, b.colorId, b.change.asRequest(), b.owner, key, ifMatch(b.base))
        }.withVersion()
        is Editing.DeletePart -> json.withPrecondition(Json::partConflict, ::deleteClassify) {
            parts.deletePart(b.partNumber, b.colorId, b.owner, key, ifMatch(b.base))
        }.first
        is Editing.RecordFigure -> classify(safeCall { figures.addMinifig(b.entry.asRequest(), key) })
        is Editing.EditFigure -> json.withPrecondition(Json::figureConflict, ::classify) {
            figures.updateMinifig(b.figNumber, b.change.asRequest(), b.owner, key, ifMatch(b.base))
        }.withVersion()
        is Editing.DeleteFigure -> json.withPrecondition(Json::figureConflict, ::deleteClassify) {
            figures.deleteMinifig(b.figNumber, b.owner, key, ifMatch(b.base))
        }.first
    }
}
