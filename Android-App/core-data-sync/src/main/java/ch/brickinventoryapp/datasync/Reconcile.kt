package ch.brickinventoryapp.datasync

import ch.brickinventoryapp.contract.GenericResponse
import ch.brickinventoryapp.contract.OutboxBatchRequest
import ch.brickinventoryapp.contract.UpdateQuantityRequest
import ch.brickinventoryapp.core.datasync.BuildConfig
import ch.brickinventoryapp.data.repository.SendOutcome
import ch.brickinventoryapp.data.repository.asRequest
import ch.brickinventoryapp.data.repository.classify
import ch.brickinventoryapp.data.repository.deleteClassify
import ch.brickinventoryapp.data.repository.figureConflict
import ch.brickinventoryapp.data.repository.ifMatch
import ch.brickinventoryapp.data.repository.partConflict
import ch.brickinventoryapp.data.repository.withPrecondition
import ch.brickinventoryapp.dataapi.stock.OutboxState
import ch.brickinventoryapp.dataapi.stock.OutboxState.DiscardedChange
import ch.brickinventoryapp.dataapi.stock.OutboxState.HeldChange
import ch.brickinventoryapp.dataapi.stock.OutboxState.WaitingChange
import ch.brickinventoryapp.dataapi.stock.ReconcileEvent
import ch.brickinventoryapp.dataremote.api.MinifigsApi
import ch.brickinventoryapp.dataremote.api.PartsApi
import ch.brickinventoryapp.dataremote.api.SetsApi
import ch.brickinventoryapp.dataremote.api.adoptGalleryRow
import ch.brickinventoryapp.dataremote.api.galleryRow
import ch.brickinventoryapp.dataremote.client.safeCall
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
import ch.brickinventoryapp.offline.Slots
import ch.brickinventoryapp.offline.changeOne
import ch.brickinventoryapp.offline.recoverAttempts
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.Json
import java.util.concurrent.TimeUnit
import javax.inject.Inject
import javax.inject.Singleton

internal interface EditingSender {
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
        if (id in inFlight) return@withLock false
        val area = store.area() ?: return@withLock false
        val item = outbox.all(area).firstOrNull { it.id == id } ?: return@withLock false
        outbox.remove(id)
        store.tags.forget(item.editing.kind, area)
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
        val area = store.area() ?: return@withLock ReconcileOutcome.NOT_SIGNED_IN
        store.recoverAttempts()
        val affected = mutableSetOf<StockKind>()
        // Before sending: what can no longer be read is reported instead of skipped; its list no longer
        // matches the server's, whichever list it was.
        lock.withLock { if (outbox.cleanUnreadable(area) > 0) OUTBOX_KINDS.forEach { store.tags.forget(it, area) } }
        // A run that died after an accept left its created sets on disk: their tiles are swapped now.
        adoptCreated(area)
        try {
            jobRun(area, RunState(counted), affected)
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

    private suspend fun jobRun(area: String, run: RunState, affected: MutableSet<StockKind>): ReconcileOutcome {
        while (true) {
            // Immediately before every send: the guard attaches the token that applies
            // NOW. After an account switch the item would otherwise go out under a foreign account.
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
            lock.withLock { holdTooOld(area, p, affected) }
            reportFinished(area, p.editing.kind, affected)
        }
        if (fresh.isEmpty()) return true
        val group = fresh.inOneBatch()
        val batched = if (run.batch && group.size > 1) sender.sendBatch(group.map { it.editing to it.key }) else null
        val sent = if (batched != null) group else group.take(1)
        if (batched == null) {
            run.batch = run.batch && group.size == 1
            // Only the item that goes out alone stays in flight; the other heads may be discarded meanwhile.
            lock.withLock { inFlight = sent.mapTo(mutableSetOf()) { it.id } }
        }
        val answers = batched ?: listOf(sender.send(sent.single().editing, sent.single().key))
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
            if (e.createdSet != null) adoptCreated(area)
            if (!sender.adoptAccepted(p.editing, e, area)) store.unconfirmed(area, p, affected)
        }
        reportFinished(area, p.editing.kind, affected)
    }

    /** Sent now, a lost first answer would make it act twice; the user decides whether it goes out as a new edit. */
    private suspend fun holdTooOld(area: String, p: OutboxItem, affected: MutableSet<StockKind>) {
        outbox.settle(area, p.id, HeldItem(0, p.editing, p.created, conflict = false, expired = true), null)
        store.unconfirmed(area, p, affected)
    }

    /** Applies the server's verdict on [p] to the outbox; true if it stays in front for a later run. */
    private suspend fun settle(area: String, p: OutboxItem, e: SendOutcome, run: RunState, affected: MutableSet<StockKind>): Boolean {
        when (e) {
            // The row is brought up to date after the lock (accepted()), since that may ask the server.
            is SendOutcome.Accepted -> outbox.accept(area, p.id, p.followers(e.version), p.created(e.createdSet))
            is SendOutcome.Conflict -> {
                // Held and removed in one step, as with a discard; the reload shows the server's state.
                outbox.settle(area, p.id, HeldItem(0, p.editing, p.created, conflict = true, server = e.server), null)
                store.unconfirmed(area, p, affected)
            }
            is SendOutcome.Rejected -> discard(area, p, e.message, e.httpCode, affected)
            SendOutcome.Later -> {
                if (!run.counted) return true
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
        if (kind !in affected || outbox.countOf(area, kind) > 0) return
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
        store.unconfirmed(area, p, affected)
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

        /** The server's limit for one batch (OutboxBatchRequest in src/contract/inventory.ts). */
        const val MAX_BATCH: Int = 50

        /** Single sends: two „later“ of different entries in a row end the run instead of trying every entry. */
        const val STOP_AFTER_LATER: Int = 2

        /** The lists the outbox changes. */
        private val OUTBOX_KINDS = listOf(StockKind.SETS, StockKind.WANTED_LIST, StockKind.MANUAL_PARTS, StockKind.MANUAL_FIGURES)
    }
}

private const val HTTP_NOT_FOUND = 404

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
        val row = sets.galleryRow(set.created)
        // Without the server's row the local assumption stays; then the next refresh fetches the list whole.
        if (row == null) store.tags.forget(StockKind.SETS, area) else store.adoptGalleryRow(row, area, replaces = set.requested)
    }

    override suspend fun sendBatch(items: List<Pair<Editing, String>>): List<SendOutcome>? {
        val request = OutboxBatchRequest(items = items.map { (e, key) -> e.batchItem(key, json) })
        return when (val r = safeCall { sets.postOutboxBatch(request) }) {
            is Outcome.Success -> {
                val byKey = r.data.results.associateBy { it.key }
                items.map { (e, key) -> byKey[key]?.let { e.answerOf(it.status, it.body, json) } ?: SendOutcome.Later }
            }
            // An older server without the route: the items go one by one.
            is Outcome.Failure.Server -> if (r.status == HTTP_NOT_FOUND) null else List(items.size) { SendOutcome.Later }
            // No verdict on any item: a refused or lost batch must not discard edits the server never judged.
            is Outcome.Failure -> List(items.size) { SendOutcome.Later }
        }
    }

    override suspend fun adoptAccepted(b: Editing, accepted: SendOutcome.Accepted, area: String): Boolean = when (b) {
        // The set's server row carries the quantity's effect on value and totals.
        is Editing.SetQuantity -> sets.galleryRow(b.setNumber)?.let {
            store.adoptGalleryRow(it, area)
            true
        } ?: false
        // adoptCreated() swaps the tile for the server's row.
        is Editing.RecordSet -> accepted.createdSet != null
        // A row still on the edit's version shows the edit; only the new version is missing, and the next edit sends it as
        // If-Match. Any other row came from the server since and may lack the edits behind this one.
        is Editing.EditPart -> accepted.version?.let { v ->
            store.changeOne(Slots.MANUAL_PARTS, area, Slots.manualPartPrefix(b.partNumber, b.colorId), b::matches) { row ->
                row.copy(version = v).takeIf { row.version == b.base }
            }
        } ?: false
        is Editing.EditFigure -> accepted.version?.let { v ->
            store.changeOne(Slots.MANUAL_FIGURES, area, Slots.manualFigurePrefix(b.figNumber), b::matches) { row ->
                row.copy(version = v).takeIf { row.version == b.base }
            }
        } ?: false
        // In no list; the set detail asks for its count.
        is Editing.SetMissing -> true
        // Gone locally as on the server.
        is Editing.DeletePart, is Editing.DeleteFigure, is Editing.DeleteWantedItem -> true
        // A new entry: name, image and prices only the server knows.
        is Editing.RecordPart, is Editing.RecordFigure, is Editing.CreateWantedItem -> false
    }

    override suspend fun send(b: Editing, key: String): SendOutcome = when (b) {
        is Editing.SetQuantity -> classify(
            safeCall {
                sets.updateSetQuantity(b.setNumber, UpdateQuantityRequest(quantityDelta = b.step), key)
            }
        )
        is Editing.SetMissing -> deleteClassify(safeCall { sets.putMissingParts(b.setNumber, b.missing.asRequest(), key) })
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
