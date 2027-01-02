package ch.brickinventoryapp.offline.room

import androidx.room.withTransaction
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.EntryValues
import ch.brickinventoryapp.model.domain.asMoney
import ch.brickinventoryapp.model.local.Local
import ch.brickinventoryapp.model.local.StockKind
import ch.brickinventoryapp.offline.CreatedSet
import ch.brickinventoryapp.offline.Editing
import ch.brickinventoryapp.offline.FilterColumns
import ch.brickinventoryapp.offline.HeldItem
import ch.brickinventoryapp.offline.InitialForm
import ch.brickinventoryapp.offline.LocalInventory
import ch.brickinventoryapp.offline.LocalRow
import ch.brickinventoryapp.offline.Outbox
import ch.brickinventoryapp.offline.Outbox.DiscardedItem
import ch.brickinventoryapp.offline.OutboxItem
import ch.brickinventoryapp.offline.Rebase
import ch.brickinventoryapp.offline.STORED_ITEM_KEY_PREFIX
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.mapLatest
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import javax.inject.Inject

/** [LocalInventory] via Room: rows and state per area and kind. */
internal class RoomInventory @Inject constructor(
    private val db: InventoryDatabase,
    private val gate: StockGate,
) : LocalInventory {
    private val dao get() = db.stock()

    override fun observe(area: String, kind: StockKind): Flow<Local<LocalRow>> =
        onChangeOf(area, kind) { state -> Local(dao.read(area, kind.name).map(::asLocal), state) }

    override fun observe(area: String, kind: StockKind, filter: FilterColumns): Flow<Local<LocalRow>> =
        onChangeOf(area, kind) { state -> Local(rows(area, kind, filter), state) }

    private suspend fun rows(area: String, kind: StockKind, f: FilterColumns): List<LocalRow> {
        val gramsAlso = gramQuery(f.searchAlso)
        // A second search too short for the index must be looked for in every row, so then the first may not narrow either.
        val grams = gramQuery(f.searchText).takeIf { f.searchAlso == null || gramsAlso != null }
        return dao.filter(
            area, kind.name, grams, f.searchText?.let(::containsPattern), f.theme, f.storageLocation, f.color,
            f.category, f.sparePart, f.condition, gramsAlso, f.searchAlso?.let(::containsPattern)
        ).map(::asLocal)
    }

    /**
     * Room invalidates per table, so watching `stock` itself would re-read every list on any write to any list.
     * The list's revision and state move only when this list changes (every write path bumps the revision); only
     * then is the list read again, once, while other lists' writes cost a single-row query. No comparison with
     * the previous list: it would keep the whole list's JSON in memory, and the decoder skips unchanged rows.
     */
    @OptIn(ExperimentalCoroutinesApi::class)
    private fun <T> onChangeOf(area: String, kind: StockKind, read: suspend (Long?) -> T): Flow<T> =
        dao.observeMark(area, kind.name)
            .distinctUntilChanged()
            .mapLatest { read(it.state) }
            .acrossDeviceLock(gate)

    // Room re-runs the query on every write to the table; only a change to this row goes on.
    override fun observeOne(area: String, kind: StockKind, key: String): Flow<LocalRow?> =
        dao.observeOne(area, kind.name, key).distinctUntilChanged().map { it?.let(::asLocal) }.acrossDeviceLock(gate)

    override suspend fun read(area: String, kind: StockKind) =
        Local(dao.read(area, kind.name).map(::asLocal), dao.state(area, kind.name))

    override suspend fun filter(area: String, kind: StockKind, filter: FilterColumns): Local<LocalRow> =
        Local(rows(area, kind, filter), dao.state(area, kind.name))

    override suspend fun replace(area: String, kind: StockKind, rows: List<LocalRow>, state: Long?) =
        dao.replace(
            area,
            kind.name,
            // Duplicate keys would violate the primary key; the later row applies.
            rows.associateBy { it.key }.values.mapIndexed { i, row -> asRow(row, area, kind, i) },
            state
        )

    override suspend fun syncRows(area: String, kind: StockKind, rows: List<LocalRow>) =
        dao.syncRows(area, kind.name, rows.associateBy { it.key }.values.mapIndexed { i, row -> asRow(row, area, kind, i) })

    override suspend fun upsertOne(area: String, kind: StockKind, key: String, row: LocalRow?, replaces: String?, state: Long?) =
        dao.upsertOne(area, kind.name, key, row?.let { asRow(it, area, kind, 0) }, replaces, state)

    override suspend fun applyRows(
        area: String,
        kind: StockKind,
        rows: List<LocalRow>,
        removed: List<String>,
        state: Long?,
        front: Boolean
    ) = dao.applyRows(area, kind.name, rows.associateBy { it.key }.values.map { asRow(it, area, kind, 0) }, removed, state, front)

    override suspend fun readUnder(area: String, kind: StockKind, prefix: String): List<LocalRow> =
        dao.between(area, kind.name, prefix, prefix.dropLast(1) + (prefix.last() + 1)).map(::asLocal)

    override suspend fun <R> atomically(block: suspend () -> R): R = db.withTransaction { block() }

    // Room re-runs this only on writes to stock_revision, i.e. when a list really changed.
    override fun observeRevision(area: String, kind: StockKind): Flow<Long> =
        dao.observeRevision(area, kind.name).map { it ?: 0L }.distinctUntilChanged().acrossDeviceLock(gate)

    // One text per list: the tags are read and written whole, never one page alone.
    override suspend fun tags(area: String, kind: StockKind): List<String>? =
        dao.tags(area, kind.name)?.split(TAG_SEPARATOR)?.takeIf { it.isNotEmpty() && it.none(String::isEmpty) }

    override suspend fun rememberTags(area: String, kind: StockKind, tags: List<String>?) {
        if (tags.isNullOrEmpty()) {
            dao.forgetTags(
                area,
                kind.name
            )
        } else {
            dao.setTags(InventoryTags(area, kind.name, tags.joinToString(TAG_SEPARATOR)))
        }
    }

    override suspend fun touch(area: String, kind: StockKind, state: Long) = dao.setStatus(InventoryStatus(area, kind.name, state))

    override suspend fun cleanOther(area: String) {
        dao.deleteOtherRows(area)
        dao.deleteOtherStates(area)
        dao.deleteOtherRevisions(area)
        dao.deleteOtherGrams(area)
        dao.deleteOtherTags(area)
    }

    override suspend fun empty() {
        dao.emptyRows()
        dao.emptyStates()
        dao.emptyRevisions()
        dao.emptyGrams()
        dao.emptyTags()
    }
}

/** An ETag is a quoted string without line breaks: a line break cannot occur inside one. */
private const val TAG_SEPARATOR = "\n"

private fun asLocal(row: InventoryRow) = with(row) {
    LocalRow(key, content, FilterColumns(searchText, theme, storageLocation, color, category, sparePart, condition), shape)
}

private fun asRow(row: LocalRow, area: String, kind: StockKind, position: Int) = with(row.columns) {
    InventoryRow(
        area, kind.name, row.key, position, row.content, searchText.orEmpty(), theme, storageLocation, color, category,
        sparePart, condition, row.shape
    )
}

/** „Contains“ as LIKE pattern; `%`, `_` and `\` apply literally as at the server (`likeSearch.ts`). */
internal fun containsPattern(search: String): String =
    "%" + search.lowercase().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"

/**
 * [Outbox] via Room; every item lies in the [InitialForm]. Reading never writes:
 * an unreadable item stays until [cleanUnreadable] reports it as discarded.
 */
internal class RoomOutbox @Inject constructor(
    private val db: InventoryDatabase,
    private val gate: StockGate,
    private val json: Json,
) : Outbox {
    private val dao get() = db.outbox()

    override fun count(area: String) = dao.count(area).acrossDeviceLock(gate)

    override suspend fun enqueue(area: String, editing: Editing, now: Long, key: String) = db.withTransaction {
        dao.addOne(row(area, editing, now, key)).also { replaced(area, editing, it) }
    }

    /** What [editing], waiting as [id], says anew goes, whether it waits or is held. */
    private suspend fun replaced(area: String, editing: Editing, id: Long) {
        val what = editing.replaces ?: return
        for (row in dao.all(area)) if (row.id < id && read(row)?.editing?.replaces == what) dao.remove(row.id)
        dropHeld(area, what)
    }

    private suspend fun dropHeld(area: String, what: String) {
        for (row in db.held().all(area)) if (heldItem(row)?.editing?.replaces == what) db.held().remove(row.id)
    }

    private fun row(area: String, editing: Editing, now: Long, key: String) =
        OutboxRow(area = area, editing = InitialForm.encode(json, editing), created = now, key = key, kind = editing.kind.name)

    override suspend fun begin(area: String, editing: Editing, now: Long, key: String): Long = db.withTransaction {
        editing.replaces?.let { dropHeld(area, it) }
        dao.addOne(row(area, editing, now, key).copy(direct = true))
    }

    // An unreadable one was never applied here: as a waiting item it is reported by cleanUnreadable().
    override suspend fun started(area: String): List<OutboxItem> = dao.started(area).mapNotNull { row ->
        read(row).also { if (it == null) dao.waits(row.id) }
    }

    override suspend fun waits(id: Long) = db.withTransaction {
        dao.waits(id)
        val row = dao.one(id)
        val item = row?.let(::read)
        if (row != null && item != null) replaced(row.area, item.editing, id)
    }

    override suspend fun all(area: String) = dao.all(area).mapNotNull { read(it) }

    override suspend fun countOf(area: String, kind: StockKind): Int = dao.countOf(area, kind.name)

    override suspend fun first(area: String): OutboxItem? = dao.all(area).firstNotNullOfOrNull { read(it) }

    override suspend fun cleanUnreadable(area: String): Int {
        val unreadable = dao.all(area).filter { read(it) == null }
        for (row in unreadable) {
            // First record the hint, then remove: if the process dies in between, the hint stays.
            val target = InitialForm.targetFrom(json, row.editing) ?: "?"
            val key = row.key.ifBlank { "$STORED_ITEM_KEY_PREFIX${row.id}" }
            rememberDiscarded(area, DiscardedItem(key, target, "", null, unreadable = true))
            dao.remove(row.id)
        }
        return unreadable.size
    }

    override suspend fun remove(id: Long) = dao.remove(id)

    override suspend fun settle(area: String, id: Long, held: HeldItem?, discarded: DiscardedItem?) = db.withTransaction {
        if (dao.one(id) != null) {
            discarded?.let { rememberDiscarded(area, it) }
            held?.let { hold(area, it) }
            dao.remove(id)
        }
    }

    override suspend fun attemptFailed(id: Long) = dao.attemptFailed(id)

    override suspend fun giveUp(area: String) = db.withTransaction {
        dao.emptyArea(area)
        db.held().emptyArea(area)
    }

    override suspend fun any(): Boolean = dao.any() || db.held().any()

    override suspend fun accept(area: String, id: Long, follow: Rebase?, created: CreatedSet?) = db.withTransaction {
        dao.remove(id)
        created?.let { remember(area, CREATED_SETS, it.id, json.encodeToString(CreatedSetRow.serializer(), CreatedSetRow.of(it))) }
        if (follow != null) {
            for (row in dao.all(area)) {
                val e = read(row)?.editing ?: continue
                if (e.entryKey == follow.entry && e.base == follow.from) {
                    dao.rewrite(row.id, InitialForm.encode(json, e.rebased(follow.to)))
                }
            }
        }
    }

    // Like discarded items: rows of their own kind in `stock`, durable without a new table and gone with sign-out.
    override suspend fun createdSets(area: String): List<CreatedSet> = stock.read(area, CREATED_SETS).mapNotNull(::createdSet)

    // Outside the suspend function: a row from an older version that no longer reads is skipped, never a cancellation.
    private fun createdSet(row: InventoryRow): CreatedSet? =
        runCatching { json.decodeFromString(CreatedSetRow.serializer(), row.content) }.getOrNull()?.let {
            CreatedSet(row.key, it.requested, it.created)
        }

    override suspend fun adopted(area: String, id: String) = stock.deleteKeys(area, CREATED_SETS, listOf(id))

    override suspend fun hold(area: String, item: HeldItem) {
        val server = item.server?.let { json.encodeToString(ServerF1.serializer(), ServerF1.of(it)) }
        db.held().add(
            HeldRow(
                area = area,
                editing = InitialForm.encode(json, item.editing),
                created = item.created,
                conflict = item.conflict,
                message = if (item.expired) EXPIRED_MARK else item.message,
                httpCode = item.httpCode,
                server = server
            )
        )
    }

    // An item a later update can no longer read stays in the table until sign-out rather than vanish unseen.
    override fun held(area: String): Flow<List<HeldItem>> =
        db.held().observe(area).map { rows -> rows.mapNotNull(::heldItem) }.acrossDeviceLock(gate)

    // An unreadable row is reported like an unreadable outbox item, in the same step as its removal.
    override suspend fun release(area: String, id: Long): HeldItem? = db.withTransaction {
        val row = db.held().one(area, id) ?: return@withTransaction null
        val item = heldItem(row)
        if (item == null) {
            val target = InitialForm.targetFrom(json, row.editing) ?: "?"
            val message = row.message.takeUnless { it == EXPIRED_MARK }.orEmpty()
            rememberDiscarded(area, DiscardedItem("held-${row.id}", target, message, row.httpCode, unreadable = true))
        }
        db.held().remove(id)
        item
    }

    override suspend fun requeue(area: String, id: Long, editing: Editing, now: Long, key: String): Boolean =
        db.withTransaction {
            if (db.held().one(area, id) == null) return@withTransaction false
            enqueue(area, editing, now, key)
            db.held().remove(id)
            true
        }

    private fun heldItem(row: HeldRow): HeldItem? {
        val editing = runCatching { InitialForm.decode(json, row.editing) }.getOrNull() ?: return null
        val server = row.server?.let { runCatching { json.decodeFromString(ServerF1.serializer(), it) }.getOrNull() }
        val expired = row.message == EXPIRED_MARK
        val message = if (expired) "" else row.message
        return HeldItem(row.id, editing, row.created, row.conflict, message, row.httpCode, server?.values(), expired)
    }

    // Discarded items lie as their own kind in the table `stock`: permanent without a new schema,
    // and sign-out (clearing the stock) clears them too.
    private val stock get() = db.stock()

    override suspend fun rememberDiscarded(area: String, v: DiscardedItem) {
        val row = DiscardedRow(v.target, v.message, v.httpCode, v.unreadable, v.alreadySent)
        remember(area, DISCARDED, v.id, json.encodeToString(DiscardedRow.serializer(), row))
    }

    /** One row of an outbox [kind] in `stock`, behind the ones already there. */
    private suspend fun remember(area: String, kind: String, key: String, content: String) =
        stock.append(InventoryRow(area, kind, key, 0, content))

    override fun discarded(area: String): Flow<List<DiscardedItem>> =
        stock.observe(area, DISCARDED).map { rows ->
            rows.mapNotNull { row ->
                runCatching { json.decodeFromString(DiscardedRow.serializer(), row.content) }.getOrNull()
                    ?.let { DiscardedItem(row.key, it.target, it.message, it.httpCode, it.unreadable, it.alreadySent) }
            }
        }.acrossDeviceLock(gate)

    override suspend fun acknowledgeDiscarded(area: String, id: String) = stock.deleteKeys(area, DISCARDED, listOf(id))

    private fun read(row: OutboxRow): OutboxItem? =
        runCatching { InitialForm.decode(json, row.editing) }.getOrNull()
            ?.let { OutboxItem(row.id, it, row.created, row.attempts, row.key) }
}

/** The server's side of a conflict as it lies on disk: own field names, amounts as numbers like the outbox. */
@Serializable
internal data class ServerF1(
    val quantity: Int? = null,
    @SerialName("unit_price") val unitPrice: Double? = null,
    val condition: Condition? = null,
    @SerialName("bl_number") val blNumber: String? = null,
    val deleted: Boolean = false,
    val version: String? = null,
) {
    fun values() = EntryValues(quantity, unitPrice.asMoney(), condition, blNumber, deleted, version)

    companion object {
        fun of(v: EntryValues) = ServerF1(v.quantity, v.unitPrice?.asDouble(), v.condition, v.blNumber, v.deleted, v.version)
    }
}

/**
 * The `message` of a held row that went out of date before an answer (HeldItem.expired). A marker in the existing
 * column instead of a new one: no schema version for one flag. No server sentence starts with a NUL character.
 */
internal const val EXPIRED_MARK = "\u0000key-expired"

/** The kind under which discarded items lie in `stock`; no [StockKind] has this name. */
internal const val DISCARDED = "AUSGANG_VERWORFEN"

@Serializable
internal data class DiscardedRow(
    @SerialName("ziel") val target: String,
    @SerialName("meldung") val message: String,
    val httpCode: Int? = null,
    @SerialName("unlesbar") val unreadable: Boolean = false,
    @SerialName("already_sent") val alreadySent: Boolean = false,
)

/** The kind under which sets created from the outbox wait in `stock` until their tile is replaced. */
internal const val CREATED_SETS = "OUTBOX_CREATED_SET"

@Serializable
internal data class CreatedSetRow(val requested: String, val created: String) {
    companion object {
        fun of(c: CreatedSet) = CreatedSetRow(c.requested, c.created)
    }
}
