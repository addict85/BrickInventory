package ch.brickinventoryapp.offline.testing

import ch.brickinventoryapp.model.local.Local
import ch.brickinventoryapp.model.local.StockKind
import ch.brickinventoryapp.offline.Editing
import ch.brickinventoryapp.offline.FilterColumns
import ch.brickinventoryapp.offline.LocalInventory
import ch.brickinventoryapp.offline.LocalRow
import ch.brickinventoryapp.offline.Outbox
import ch.brickinventoryapp.offline.Outbox.DiscardedItem
import ch.brickinventoryapp.offline.OutboxItem
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update

/** The stock in memory, for tests that need no Room. */
class StorageInventory : LocalInventory {
    private val data = MutableStateFlow<Map<Pair<String, StockKind>, Local<LocalRow>>>(emptyMap())

    override fun observe(area: String, kind: StockKind): Flow<Local<LocalRow>> =
        data.map { it[area to kind] ?: Local(emptyList(), null) }.distinctUntilChanged()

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

    override suspend fun cleanOther(area: String) = data.update { old -> old.filterKeys { it.first == area } }

    override suspend fun empty() { data.value = emptyMap() }
}

/** The outbox in memory, for tests that need no Room. */
class OutboxStorage : Outbox {
    private val item = MutableStateFlow<List<Pair<String, OutboxItem>>>(emptyList())
    private val nextId = java.util.concurrent.atomic.AtomicLong(1)
    private val discarded = MutableStateFlow<List<Pair<String, DiscardedItem>>>(emptyList())

    override fun count(area: String): Flow<Int> =
        item.map { l -> l.count { it.first == area } }.distinctUntilChanged()

    override suspend fun enqueue(area: String, editing: Editing, now: Long, key: String): Long {
        val id = nextId.getAndIncrement()
        item.update { it + (area to OutboxItem(id, editing, now, 0, key)) }
        return id
    }

    override suspend fun all(area: String) = item.value.filter { it.first == area }.map { it.second }

    override suspend fun first(area: String) = all(area).minByOrNull { it.id }

    /** In memory nothing is stored as text, so nothing is unreadable. */
    override suspend fun cleanUnreadable(area: String) = 0

    override suspend fun remove(id: Long) = item.update { l -> l.filterNot { it.second.id == id } }

    override suspend fun attemptFailed(id: Long) = item.update { l ->
        l.map { if (it.second.id == id) it.first to it.second.copy(attempts = it.second.attempts + 1) else it }
    }

    override suspend fun empty() {
        item.value = emptyList()
        discarded.value = emptyList()
    }

    override suspend fun rememberDiscarded(area: String, v: DiscardedItem) =
        discarded.update { l -> l.filterNot { it.first == area && it.second.id == v.id } + (area to v) }

    override fun discarded(area: String): Flow<List<DiscardedItem>> =
        discarded.map { l -> l.filter { it.first == area }.map { it.second } }.distinctUntilChanged()

    override suspend fun acknowledgeDiscarded(area: String, id: String) =
        discarded.update { l -> l.filterNot { it.first == area && it.second.id == id } }
}
