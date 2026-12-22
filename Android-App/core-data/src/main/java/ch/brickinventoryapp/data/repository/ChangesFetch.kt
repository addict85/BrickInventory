package ch.brickinventoryapp.data.repository

import ch.brickinventoryapp.dataremote.device.NetworkState.RetryPolicy
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.offline.Domain
import ch.brickinventoryapp.offline.OfflineStore

/**
 * What the server changed since a cursor. [reset]: the cursor no longer applies, the list must come whole.
 * [removed] are keys of the [Domain], [cursor] is where the next call continues.
 */
public data class ListChanges<T>(val reset: Boolean, val cursor: String?, val changed: List<T>, val removed: List<String>)

/** A whole list with the cursor its first page named, for [refreshByChanges]. */
public data class WholeList<T>(val list: List<T>, val cursor: String?)

/**
 * Refreshes a list the server can answer as changes since a cursor: with a held cursor one call brings what changed,
 * and only those rows are written. Without one, or when the server answers `reset`, the list comes whole through
 * [whole] and its cursor is held for next time.
 */
public suspend fun <T : Any> OfflineStore.refreshByChanges(
    domain: Domain<T>,
    retry: RetryPolicy,
    changes: suspend (since: String) -> Outcome<ListChanges<T>>,
    whole: suspend () -> Outcome<WholeList<T>>,
): Outcome<Unit> {
    val before = area() ?: return Outcome.Success(Unit)
    val since = tags.changesCursor(domain, before)
    if (since != null) {
        val r = retry.retry { changes(since) }
        if (r is Outcome.Failure) return r
        val c = (r as Outcome.Success).data
        val cursor = c.cursor
        if (!c.reset && cursor != null) {
            if (area() == before) adoptChanges(domain, c.changed, c.removed, cursor, before)
            return Outcome.Success(Unit)
        }
    }
    val all = whole()
    if (all is Outcome.Failure) return all
    val w = (all as Outcome.Success).data
    if (area() == before) adopt(domain, w.list, area = before, changesCursor = w.cursor)
    return Outcome.Success(Unit)
}
