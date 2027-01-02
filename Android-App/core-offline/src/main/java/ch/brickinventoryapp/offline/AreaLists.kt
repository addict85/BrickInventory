package ch.brickinventoryapp.offline

import ch.brickinventoryapp.model.local.Local
import ch.brickinventoryapp.model.local.StockKind
import kotlinx.coroutines.sync.Mutex
import kotlinx.serialization.json.Json
import java.util.concurrent.ConcurrentHashMap

/**
 * The lists of an area as rows of the [stock], with one lock per area and list. The [OfflineStore] and its
 * [OutboxQueue] both change lists, so locking, applying and the row form live here once; reading, changing and writing
 * a list must not overtake each other, otherwise the later write overwrites the earlier one (lost change).
 */
internal class AreaLists(
    val stock: LocalInventory,
    private val json: Json,
    private val log: (String) -> Unit,
    val clock: () -> Long,
) {
    private val lock = ConcurrentHashMap<Pair<String, StockKind>, Mutex>()

    val adoptions = Adoptions()

    /** The same count for the other direction: changes the server already has, written into the stored list. */
    val writes = Adoptions()

    @Volatile private var claimed: String? = null

    fun lock(b: String, kind: StockKind) = lock.getOrPut(b to kind) { Mutex() }

    /** Another account's rows go when its successor first writes, once: the cleanup scans every table. */
    suspend fun claim(b: String) {
        if (claimed == b) return
        stock.cleanOther(b)
        claimed = b
    }

    /** Call only under the lock of ([b], [kind]). */
    suspend fun applyLocked(kind: StockKind, w: OfflineStore.Effect, b: String) = when (kind.takeIf { w !is Editing || w.inList }) {
        StockKind.SETS -> applyChangeTo(Slots.SETS, b, w)
        StockKind.WANTED_LIST -> applyChangeTo(Slots.WANTED_LIST, b, w)
        StockKind.MANUAL_PARTS -> applyChangeTo(Slots.MANUAL_PARTS, b, w)
        StockKind.MANUAL_FIGURES -> applyChangeTo(Slots.MANUAL_FIGURES, b, w)
        StockKind.PRICE_ALARMS -> applyChangeTo(Slots.PRICE_ALERTS, b, w)
        StockKind.STORAGE_LOCATIONS -> applyChangeTo(Slots.STORAGE_LOCATIONS, b, w)
        // Only delivered by the server, never edited locally.
        StockKind.PARTS, StockKind.FIGURES, StockKind.VOUCHERS, StockKind.METRICS,
        StockKind.CATALOG_META, StockKind.VALUATION, StockKind.PARTS_VALUATION, StockKind.FIGURES_VALUATION,
        StockKind.PROFIT, StockKind.VALUE_HISTORY, StockKind.HOUSEHOLD, StockKind.HOUSEHOLD_MEMBERS, null -> Unit
    }

    private suspend fun <T : Any> applyChangeTo(domain: Domain<T>, b: String, w: OfflineStore.Effect) {
        val reach = domain.reach(w)
        if (reach == null) {
            val old = decode(domain, stock.read(b, domain.kind))
            stock.syncRows(b, domain.kind, encode(domain, domain.apply(old.list, w)))
            return
        }
        // An edit of one entry reads and writes that entry alone, not the thousands beside it.
        val old = under(domain, b, reach)
        val now = domain.apply(old, w)
        val kept = now.mapTo(mutableSetOf(), domain.key)
        stock.applyRows(b, domain.kind, encode(domain, now - old.toSet()), old.map(domain.key).filterNot { it in kept }, null, front = true)
    }

    /** The readable rows whose key begins with [prefix], in the list's order. */
    suspend fun <T : Any> under(domain: Domain<T>, b: String, prefix: String): List<T> =
        stock.readUnder(b, domain.kind, prefix).mapNotNull { decodeOne(domain, it) }

    fun <T : Any> encode(domain: Domain<T>, list: List<T>) =
        list.map { LocalRow(domain.key(it), domain.form.encode(json, it), domain.columns(it), domain.form.version) }

    /**
     * Rows that can no longer be read are dropped instead of blocking the list —
     * but not silently: their number stands in [Local.discarded] and goes into the [log].
     */
    fun <T : Any> decode(domain: Domain<T>, l: Local<LocalRow>): Local<T> {
        val read = l.list.mapNotNull { row -> decodeOne(domain, row) }
        val discarded = l.list.size - read.size
        if (discarded > 0) reportUnreadable(domain, discarded, l.list.size)
        return Local(read, l.state, discarded)
    }

    fun reportUnreadable(domain: Domain<*>, discarded: Int, of: Int) =
        log("Store ${domain.kind}: $discarded of $of rows unreadable, discarded")

    fun <T : Any> decodeOne(domain: Domain<T>, row: LocalRow): T? =
        runCatching { domain.form.decode(json, row.content, row.shape) }.getOrNull()

    fun <T : Any> incremental(domain: Domain<T>, order: Comparator<in T>?): () -> IncrementalList<T> =
        { IncrementalList(domain, this, order) }
}

/**
 * How often something happened to a list, per area: a direct write asks whether a server list was taken over while it
 * ran, a fetch whether a write came in while it was on its way.
 */
internal class Adoptions {
    private val number = ConcurrentHashMap<Pair<String, StockKind>, Long>()

    fun of(area: String, kind: StockKind): Long = number[area to kind] ?: 0L

    /** Call only under the list's lock. */
    fun count(area: String, kind: StockKind) {
        number[area to kind] = of(area, kind) + 1
    }
}

/**
 * What decides whether a row must be decoded again: its shape and a 64-bit hash of its text with the length.
 * 64 bits because a collision would keep showing an old value; with 32 bits that was one edit in four billion.
 */
internal data class RowFingerprint(val shape: Int?, val length: Int, val hash: Long) {
    companion object {
        fun of(row: LocalRow): RowFingerprint = RowFingerprint(row.shape, row.content.length, fnv64(row.content))
    }
}

private const val FNV_OFFSET = -0x340d631b7bdddcdbL
private const val FNV_PRIME = 0x100000001b3L

/** FNV-1a over the UTF-16 units. The docids of the search index are made with it (gramsId), so it must not change. */
internal fun fnv64(text: String): Long {
    var h = FNV_OFFSET
    for (c in text) h = (h xor c.code.toLong()) * FNV_PRIME
    return h
}
