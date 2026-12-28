package ch.brickinventoryapp.offline.testing

import ch.brickinventoryapp.model.local.Local
import ch.brickinventoryapp.model.local.StockKind
import ch.brickinventoryapp.offline.CreatedSet
import ch.brickinventoryapp.offline.Editing
import ch.brickinventoryapp.offline.FilterColumns
import ch.brickinventoryapp.offline.HeldItem
import ch.brickinventoryapp.offline.LocalInventory
import ch.brickinventoryapp.offline.LocalRow
import ch.brickinventoryapp.offline.Outbox
import ch.brickinventoryapp.offline.Outbox.DiscardedItem
import ch.brickinventoryapp.offline.OutboxItem
import ch.brickinventoryapp.offline.Rebase
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import java.util.concurrent.atomic.AtomicLong

/** The stock in memory, for tests that need no Room. */
class StorageInventory : LocalInventory {
    private val data = MutableStateFlow<Map<Pair<String, StockKind>, Local<LocalRow>>>(emptyMap())

    override fun observe(area: String, kind: StockKind): Flow<Local<LocalRow>> =
        data.map { it[area to kind] ?: Local(emptyList(), null) }.distinctUntilChanged()

    override fun observe(area: String, kind: StockKind, filter: FilterColumns): Flow<Local<LocalRow>> =
        observe(area, kind).map { l -> l.copy(list = l.list.filter { filter.hits(it.columns) }) }.distinctUntilChanged()

    override fun observeOne(area: String, kind: StockKind, key: String): Flow<LocalRow?> =
        observe(area, kind).map { l -> l.list.firstOrNull { it.key == key } }.distinctUntilChanged()

    override suspend fun read(area: String, kind: StockKind) =
        data.value[area to kind] ?: Local(emptyList(), null)

    override suspend fun filter(area: String, kind: StockKind, filter: FilterColumns) =
        read(area, kind).let { l -> l.copy(list = l.list.filter { filter.hits(it.columns) }) }

    override suspend fun replace(area: String, kind: StockKind, rows: List<LocalRow>, state: Long?) =
        data.update { old ->
            old + (
                (area to kind) to Local(
                    rows.associateBy { it.key }.values.toList(),
                    state ?: old[area to kind]?.state
                )
                )
        }

    override suspend fun syncRows(area: String, kind: StockKind, rows: List<LocalRow>) =
        replace(area, kind, rows, null)

    override suspend fun upsertOne(area: String, kind: StockKind, key: String, row: LocalRow?, replaces: String?, state: Long?) {
        val old = read(area, kind).list
        val at = old.indexOfFirst { it.key == key }
        val others = old.filterNot { it.key == key || it.key == replaces }.toMutableList()
        if (row != null) if (at >= 0) others.add(minOf(at, others.size), row) else others.add(row)
        replace(area, kind, others, state)
    }

    override suspend fun applyRows(
        area: String,
        kind: StockKind,
        rows: List<LocalRow>,
        removed: List<String>,
        state: Long?,
        front: Boolean
    ) {
        val new = rows.associateBy { it.key }
        val old = read(area, kind).list
        val kept = old.filterNot { it.key in removed }.map { new[it.key] ?: it }
        val fresh = new.values - kept.toSet()
        replace(area, kind, if (front) fresh + kept else kept + fresh, state)
    }

    override suspend fun readUnder(area: String, kind: StockKind, prefix: String) =
        read(area, kind).list.filter { it.key.startsWith(prefix) }

    /** In memory no process dies between two steps. */
    override suspend fun <R> atomically(block: suspend () -> R): R = block()

    // The rows themselves as mark: in memory every changed list is a new value.
    override fun observeRevision(area: String, kind: StockKind): Flow<Long> =
        observe(area, kind).map { it.list.hashCode().toLong() }

    private val tags = MutableStateFlow<Map<Pair<String, StockKind>, List<String>>>(emptyMap())

    override suspend fun tags(area: String, kind: StockKind): List<String>? = tags.value[area to kind]

    override suspend fun rememberTags(area: String, kind: StockKind, tags: List<String>?) =
        this.tags.update { if (tags == null) it - (area to kind) else it + ((area to kind) to tags) }

    override suspend fun touch(area: String, kind: StockKind, state: Long) =
        data.update { old -> old + ((area to kind) to (old[area to kind] ?: Local(emptyList(), null)).copy(state = state)) }

    override suspend fun cleanOther(area: String) {
        data.update { old -> old.filterKeys { it.first == area } }
        tags.update { old -> old.filterKeys { it.first == area } }
    }

    override suspend fun empty() {
        data.value = emptyMap()
        tags.value = emptyMap()
    }
}

/**
 * The outbox in memory, for tests that need no Room: queue, held edits and hints as the Room store keeps them,
 * each step on one snapshot so that it is atomic like a transaction. Held ids start at 100, apart from item ids.
 */
class OutboxStorage : Outbox {
    private val item = MutableStateFlow<List<Pair<String, OutboxItem>>>(emptyList())
    private val nextId = AtomicLong(1)
    private val discarded = MutableStateFlow<List<Pair<String, DiscardedItem>>>(emptyList())
    private val held = MutableStateFlow<List<Pair<String, HeldItem>>>(emptyList())
    private val nextHeld = AtomicLong(100)
    private val created = MutableStateFlow<List<Pair<String, CreatedSet>>>(emptyList())
    private val running = MutableStateFlow<List<Pair<String, OutboxItem>>>(emptyList())

    override fun count(area: String): Flow<Int> =
        item.map { l -> l.count { it.first == area } }.distinctUntilChanged()

    override suspend fun enqueue(area: String, editing: Editing, now: Long, key: String): Long {
        val id = nextId.getAndIncrement()
        item.update { it + (area to OutboxItem(id, editing, now, 0, key)) }
        replaced(area, editing, id)
        return id
    }

    private fun replaced(area: String, editing: Editing, id: Long) {
        val what = editing.replaces ?: return
        item.update { l -> l.filterNot { it.first == area && it.second.id < id && it.second.editing.replaces == what } }
        held.update { l -> l.filterNot { it.first == area && it.second.editing.replaces == what } }
    }

    override suspend fun begin(area: String, editing: Editing, now: Long, key: String): Long {
        val id = nextId.getAndIncrement()
        editing.replaces?.let { what ->
            held.update { l -> l.filterNot { it.first == area && it.second.editing.replaces == what } }
        }
        running.update { it + (area to OutboxItem(id, editing, now, 0, key)) }
        return id
    }

    override suspend fun started(area: String) = running.value.filter { it.first == area }.map { it.second }

    override suspend fun waits(id: Long) {
        val one = running.value.firstOrNull { it.second.id == id } ?: return
        running.update { it - one }
        item.update { l -> (l + one).sortedBy { it.second.id } }
        replaced(one.first, one.second.editing, id)
    }

    override suspend fun all(area: String) = item.value.filter { it.first == area }.map { it.second }

    override suspend fun first(area: String) = all(area).minByOrNull { it.id }

    override suspend fun countOf(area: String, kind: StockKind) = all(area).count { it.editing.kind == kind }

    /** In memory nothing is stored as text, so nothing is unreadable. */
    override suspend fun cleanUnreadable(area: String) = 0

    override suspend fun remove(id: Long) {
        running.update { l -> l.filterNot { it.second.id == id } }
        item.update { l -> l.filterNot { it.second.id == id } }
    }

    override suspend fun attemptFailed(id: Long) = item.update { l ->
        l.map { if (it.second.id == id) it.first to it.second.copy(attempts = it.second.attempts + 1) else it }
    }

    override suspend fun giveUp(area: String) {
        item.update { l -> l.filterNot { it.first == area } }
        running.update { l -> l.filterNot { it.first == area } }
        held.update { l -> l.filterNot { it.first == area } }
    }

    override suspend fun any() = item.value.isNotEmpty() || running.value.isNotEmpty() || held.value.isNotEmpty()

    override suspend fun accept(area: String, id: Long, follow: Rebase?, created: CreatedSet?) {
        created?.let { c -> this.created.update { l -> l.filterNot { it.first == area && it.second.id == c.id } + (area to c) } }
        item.update { l ->
            l.filterNot { it.second.id == id }.map { (a, z) ->
                val e = z.editing
                if (a == area && follow != null && e.entryKey == follow.entry && e.base == follow.from) {
                    a to z.copy(editing = e.rebased(follow.to))
                } else {
                    a to z
                }
            }
        }
    }

    override suspend fun createdSets(area: String): List<CreatedSet> = created.value.filter { it.first == area }.map { it.second }

    override suspend fun adopted(area: String, id: String) =
        created.update { l -> l.filterNot { it.first == area && it.second.id == id } }

    override suspend fun settle(area: String, id: Long, held: HeldItem?, discarded: DiscardedItem?) {
        if (all(area).none { it.id == id }) return
        discarded?.let { rememberDiscarded(area, it) }
        held?.let { hold(area, it) }
        remove(id)
    }

    override suspend fun hold(area: String, item: HeldItem) {
        held.update { it + (area to item.copy(id = nextHeld.getAndIncrement())) }
    }

    override fun held(area: String): Flow<List<HeldItem>> =
        held.map { l -> l.filter { it.first == area }.map { it.second } }.distinctUntilChanged()

    override suspend fun release(area: String, id: Long): HeldItem? {
        var found: HeldItem? = null
        held.update { l ->
            found = l.firstOrNull { it.first == area && it.second.id == id }?.second
            l.filterNot { it.first == area && it.second.id == id }
        }
        return found
    }

    override suspend fun requeue(area: String, id: Long, editing: Editing, now: Long, key: String): Boolean {
        if (release(area, id) == null) return false
        enqueue(area, editing, now, key)
        return true
    }

    override suspend fun rememberDiscarded(area: String, v: DiscardedItem) =
        discarded.update { l -> l.filterNot { it.first == area && it.second.id == v.id } + (area to v) }

    override fun discarded(area: String): Flow<List<DiscardedItem>> =
        discarded.map { l -> l.filter { it.first == area }.map { it.second } }.distinctUntilChanged()

    override suspend fun acknowledgeDiscarded(area: String, id: String) =
        discarded.update { l -> l.filterNot { it.first == area && it.second.id == id } }
}
