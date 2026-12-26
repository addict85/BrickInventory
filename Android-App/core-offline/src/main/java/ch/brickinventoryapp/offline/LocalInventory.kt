package ch.brickinventoryapp.offline

import ch.brickinventoryapp.model.local.Local
import ch.brickinventoryapp.model.local.StockKind
import kotlinx.coroutines.flow.Flow

/**
 * The columns the server filters by — on a row their values, in a query the pattern: what is set must be
 * equal, [searchText] contained (case-insensitive). On the row [searchText] carries the searched fields,
 * separated by line breaks, so that no hit reaches across a field boundary. [searchAlso] is only for a query: the
 * same search in other words, one of the two is enough.
 */
public data class FilterColumns(
    val searchText: String? = null,
    val theme: String? = null,
    val storageLocation: String? = null,
    val color: String? = null,
    val category: String? = null,
    val sparePart: Boolean? = null,
    val condition: String? = null,
    val searchAlso: String? = null,
) {
    /** Like the query in Room, for the in-memory store. */
    public fun hits(row: FilterColumns): Boolean =
        (searchText == null || listOfNotNull(searchText, searchAlso).any { row.searchText.orEmpty().contains(it.lowercase()) }) &&
            (theme == null || row.theme == theme) && (storageLocation == null || row.storageLocation == storageLocation) &&
            (color == null || row.color == color) && (category == null || row.category == category) &&
            (sparePart == null || row.sparePart == sparePart) && (condition == null || row.condition == condition)
}

/**
 * A row: key, the model as the server delivered it (JSON), and its filter columns. [shape] is the version of the
 * row's stored form, null when unknown (then it is read from [content]).
 */
public data class LocalRow(
    val key: String,
    val content: String,
    val columns: FilterColumns = FilterColumns(),
    val shape: Int? = null,
)

/**
 * The local store of the stock, separated per area (server and account). On the device Room
 * ([ch.brickinventoryapp.offline.room.RoomInventory]); the interface keeps the sync logic testable without
 * Android. A list comes as [Local] with the point in time at which the server last delivered it.
 */
// The store's one port to Room: reading, writing and watching a list share its transactions and its lock.
@Suppress("TooManyFunctions")
public interface LocalInventory {
    public fun observe(area: String, kind: StockKind): Flow<Local<LocalRow>>

    /** Only the rows [filter] matches, asked anew by the store itself on every change to the list. */
    public fun observe(area: String, kind: StockKind, filter: FilterColumns): Flow<Local<LocalRow>>

    /** The one row with [key]; null while there is none. */
    public fun observeOne(area: String, kind: StockKind, key: String): Flow<LocalRow?>
    public suspend fun read(area: String, kind: StockKind): Local<LocalRow>

    /** Only the rows that [filter] matches, in the order of the list. */
    public suspend fun filter(area: String, kind: StockKind, filter: FilterColumns): Local<LocalRow>

    /** Replaces the list; [state] null means „changed locally, server state stays“. */
    public suspend fun replace(area: String, kind: StockKind, rows: List<LocalRow>, state: Long?)

    /** Like [replace] without state, but writes only new, changed and deleted rows. */
    public suspend fun syncRows(area: String, kind: StockKind, rows: List<LocalRow>)

    /**
     * One row of the list: [row] under [key] (null removes it), [replaces] goes. The other rows are not read; a kept
     * row keeps its position, a new one goes after the last. [state] as in [replace].
     */
    public suspend fun upsertOne(area: String, kind: StockKind, key: String, row: LocalRow?, replaces: String?, state: Long?)

    /**
     * Several rows in one step: [rows] replace theirs in place, those under [removed] go, all others are neither read nor
     * written. New rows go after the last one, or before the first with [front]. [state] as in [replace].
     */
    public suspend fun applyRows(
        area: String,
        kind: StockKind,
        rows: List<LocalRow>,
        removed: List<String>,
        state: Long?,
        front: Boolean = false,
    )

    /** The rows whose key begins with [prefix] (not empty), in the list's order, found by the key instead of by reading the list. */
    public suspend fun readUnder(area: String, kind: StockKind, prefix: String): List<LocalRow>

    /** Runs [block] as one step on the device: dying inside leaves nothing of it, writes to the [Outbox] included. */
    public suspend fun <R> atomically(block: suspend () -> R): R

    /** A mark that changes with every write that changes rows of [kind]; first the current one. */
    public fun observeRevision(area: String, kind: StockKind): Flow<Long>

    /**
     * The server's tags (ETag) of the pages the stored list was built from, in page order; null when unknown.
     * [rememberTags] with null forgets them, so the next refresh asks without a condition.
     */
    public suspend fun tags(area: String, kind: StockKind): List<String>?
    public suspend fun rememberTags(area: String, kind: StockKind, tags: List<String>?)

    /** The server confirmed the list unchanged: only its [state] moves, no row is written. */
    public suspend fun touch(area: String, kind: StockKind, state: Long)

    /** Delete everything that does not belong to [area] — on the device only one account is ever signed in. */
    public suspend fun cleanOther(area: String)
    public suspend fun empty()
}
