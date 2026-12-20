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
    private val stock: LocalInventory,
    private val json: Json,
    private val log: (String) -> Unit,
    val clock: () -> Long,
) {
    private val lock = ConcurrentHashMap<Pair<String, StockKind>, Mutex>()

    fun lock(b: String, kind: StockKind) = lock.getOrPut(b to kind) { Mutex() }

    /** Call only under the lock of ([b], [kind]). */
    suspend fun applyLocked(kind: StockKind, w: OfflineStore.Effect, b: String) = when (kind) {
        StockKind.SETS -> applyChangeTo(Slots.SETS, b, w)
        StockKind.WANTED_LIST -> applyChangeTo(Slots.WANTED_LIST, b, w)
        StockKind.MANUAL_PARTS -> applyChangeTo(Slots.MANUAL_PARTS, b, w)
        StockKind.MANUAL_FIGURES -> applyChangeTo(Slots.MANUAL_FIGURES, b, w)
        StockKind.PRICE_ALARMS -> applyChangeTo(Slots.PRICE_ALARMS, b, w)
        StockKind.STORAGE_LOCATIONS -> applyChangeTo(Slots.STORAGE_LOCATIONS, b, w)
        // Only delivered by the server, never edited locally.
        StockKind.PARTS, StockKind.FIGURES, StockKind.VOUCHERS, StockKind.METRICS,
        StockKind.CATALOG_META, StockKind.VALUATION, StockKind.PARTS_VALUATION, StockKind.FIGURES_VALUATION,
        StockKind.PROFIT, StockKind.VALUE_HISTORY, StockKind.HOUSEHOLD, StockKind.HOUSEHOLD_MEMBERS -> Unit
    }

    private suspend fun <T : Any> applyChangeTo(domain: Domain<T>, b: String, w: OfflineStore.Effect) {
        val old = decode(domain, stock.read(b, domain.kind))
        stock.syncRows(b, domain.kind, encode(domain, domain.apply(old.list, w)))
    }

    fun <T : Any> encode(domain: Domain<T>, list: List<T>) =
        list.map { LocalRow(domain.key(it), domain.form.encode(json, it), domain.columns(it), domain.form.version) }

    /**
     * Rows that can no longer be read are dropped instead of blocking the list —
     * but not silently: their number stands in [Local.discarded] and goes into the [log].
     */
    fun <T : Any> decode(domain: Domain<T>, l: Local<LocalRow>): Local<T> {
        val read = l.list.mapNotNull { z -> decodeOne(domain, z) }
        val discarded = l.list.size - read.size
        if (discarded > 0) reportUnreadable(domain, discarded, l.list.size)
        return Local(read, l.state, discarded)
    }

    fun reportUnreadable(domain: Domain<*>, discarded: Int, of: Int) =
        log("Store ${domain.kind}: $discarded of $of rows unreadable, discarded")

    fun <T : Any> decodeOne(domain: Domain<T>, z: LocalRow): T? =
        runCatching { domain.form.decode(json, z.content, z.shape) }.getOrNull()

    fun <T : Any> decoder(domain: Domain<T>): () -> RowDecoder<T> = { RowDecoder(domain, this) }
}

/**
 * Decodes a list again after a change, but parses only rows whose text changed: an edit of one part in a list
 * of 20,000 decodes one row, the others come from the previous emission. The cache keeps a fingerprint of each
 * row's text, not the text: holding both the JSON and the decoded object doubled the list in memory.
 */
internal class RowDecoder<T : Any>(private val domain: Domain<T>, private val lists: AreaLists) {
    private class Known<T>(val fingerprint: RowFingerprint, val value: T?)

    private var known: Map<String, Known<T>> = emptyMap()

    fun decode(l: Local<LocalRow>): Local<T> {
        val next = HashMap<String, Known<T>>(l.list.size * 2)
        val read = ArrayList<T>(l.list.size)
        for (z in l.list) {
            val fingerprint = RowFingerprint.of(z)
            val before = known[z.key]
            val value = if (before != null && before.fingerprint == fingerprint) before.value else lists.decodeOne(domain, z)
            next[z.key] = Known(fingerprint, value)
            value?.let(read::add)
        }
        known = next
        val discarded = l.list.size - read.size
        return Local(read, l.state, discarded).also {
            if (discarded > 0) lists.reportUnreadable(domain, discarded, l.list.size)
        }
    }
}

/**
 * What decides whether a row must be decoded again: its shape and a 64-bit hash of its text with the length.
 * 64 bits because a collision would keep showing an old value; with 32 bits that was one edit in four billion.
 */
internal data class RowFingerprint(val shape: Int?, val length: Int, val hash: Long) {
    companion object {
        private const val FNV_OFFSET = -0x340d631b7bdddcdbL
        private const val FNV_PRIME = 0x100000001b3L

        fun of(row: LocalRow): RowFingerprint {
            var h = FNV_OFFSET
            for (c in row.content) {
                h = (h xor c.code.toLong()) * FNV_PRIME
            }
            return RowFingerprint(row.shape, row.content.length, h)
        }
    }
}
