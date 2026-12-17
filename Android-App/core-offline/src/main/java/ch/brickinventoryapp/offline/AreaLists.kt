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
        if (discarded > 0) log("Store ${domain.kind}: $discarded of ${l.list.size} rows unreadable, discarded")
        return Local(read, l.state, discarded)
    }

    fun <T : Any> decodeOne(domain: Domain<T>, z: LocalRow): T? =
        runCatching { domain.form.decode(json, z.content, z.shape) }.getOrNull()
}
