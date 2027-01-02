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
    lists.writes.count(area, domain.kind)
    true
}

/**
 * How often a change the server already has went into [kind]'s list; the mark for [adoptSince]. Edits that still
 * wait do not count: taking a list over lays them on top again.
 */
public fun OfflineStore.writes(area: String, kind: StockKind): Long = lists.writes.of(area, kind)

/**
 * [OfflineStore.adopt] for a list whose fetch began when [writes] stood at [since]: false, and nothing is taken over,
 * when a change went into the stored list since. The fetched one may not hold it: it would put the old quantity back
 * and, with its old version, turn the person's next edit into a conflict with their own one.
 */
public suspend fun <T : Any> OfflineStore.adoptSince(
    since: Long?,
    domain: Domain<T>,
    list: List<T>,
    area: String,
    tags: List<String>? = null,
    changesCursor: String? = null,
): Boolean {
    val marks = changesCursor?.let { listOf(ListTags.cursorTag(it)) } ?: tags
    lists.claim(area)
    // Under the lock: a buffer() between reading the outbox and
    // writing would otherwise get lost with the server list.
    return lists.lock(area, domain.kind).withLock {
        if (since != null && lists.writes.of(area, domain.kind) != since) return@withLock false
        val waiting = outbox.all(area).map { it.editing }.filter { it.kind == domain.kind }
        var together = list
        for (w in waiting) together = domain.overlay(together, w)
        lists.adoptions.count(area, domain.kind)
        // Tags first gone, then the rows, then the new tags: a death in between leaves no tag for rows it did not name.
        lists.stock.rememberTags(area, domain.kind, null)
        lists.stock.replace(area, domain.kind, lists.encode(domain, together), lists.clock())
        if (marks != null) lists.stock.rememberTags(area, domain.kind, marks)
        true
    }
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
        lists.writes.count(area, edit.kind)
        alone
    }

/**
 * [step] takes an edit of [kind] out of the outbox because the server has it. Counted as a write under the list's
 * lock: a list fetched before the server had the edit must not replace the stored one once nothing waits any more.
 */
public suspend fun OfflineStore.accepted(area: String, kind: StockKind, step: suspend () -> Unit): Unit =
    lists.lock(area, kind).withLock {
        step()
        lists.writes.count(area, kind)
    }

/**
 * [step] takes an edit of [kind] out of the outbox although the server did not take it. The stored list still shows
 * it, so its tags go in the same step on the device: dying in between would leave the refused value in the list
 * while the server keeps answering „unchanged“.
 */
public suspend fun OfflineStore.unaccepted(area: String, kind: StockKind, step: suspend () -> Unit): Unit =
    lists.lock(area, kind).withLock {
        lists.stock.atomically {
            step()
            lists.stock.rememberTags(area, kind, null)
        }
    }
