package ch.brickinventoryapp.offline

import ch.brickinventoryapp.model.local.StockKind
import kotlinx.coroutines.sync.withLock

/*
 * Reading and writing single entries of the store by their key, without the list around them. Beside [OfflineStore],
 * whose functions take a list as a whole.
 */

/** The first row under the key [prefix] that [which] means, without reading the list; null if there is none. */
public suspend fun <T : Any> OfflineStore.readOne(domain: Domain<T>, prefix: String, which: (T) -> Boolean): T? =
    area()?.let { lists.under(domain, it, prefix) }?.firstOrNull(which)

/**
 * Rewrites the row [readOne] finds, and only it, by [change]; false if there is none or [change] gives null. For
 * what an answer names about a row that already shows the edit: [OfflineStore.adoptOne] would lay the waiting ones
 * over it again.
 */
public suspend fun <T : Any> OfflineStore.changeOne(
    domain: Domain<T>,
    area: String,
    prefix: String,
    which: (T) -> Boolean,
    change: (T) -> T?,
): Boolean = lists.lock(area, domain.kind).withLock {
    val row = lists.under(domain, area, prefix).firstOrNull(which)?.let(change) ?: return@withLock false
    lists.stock.applyRows(area, domain.kind, lists.encode(domain, listOf(row)), emptyList(), null)
    true
}

/** How often [kind] was taken over from the server so far; the mark for [applySent]. */
public fun OfflineStore.adoptions(area: String, kind: StockKind): Long = lists.adoptions.of(area, kind)

/**
 * [edit]'s direct attempt succeeded: apply it, unless a server list was taken over since [adoptions] — it may
 * already hold the edit. Then false, the list's tags are forgotten and the caller fetches it.
 */
public suspend fun OfflineStore.applySent(edit: Editing, area: String, adoptions: Long): Boolean =
    lists.lock(area, edit.kind).withLock {
        val alone = !edit.inList || lists.adoptions.of(area, edit.kind) == adoptions
        if (alone) lists.applyLocked(edit.kind, edit, area) else lists.stock.rememberTags(area, edit.kind, null)
        alone
    }
