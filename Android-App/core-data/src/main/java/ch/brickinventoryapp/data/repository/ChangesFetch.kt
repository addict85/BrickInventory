package ch.brickinventoryapp.data.repository

import ch.brickinventoryapp.dataremote.device.NetworkState.RetryPolicy
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.offline.Domain
import ch.brickinventoryapp.offline.OfflineStore
import ch.brickinventoryapp.offline.adoptSince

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
): Outcome<Unit> = takenOver(domain) { before, writes ->
    val held = tags.changesCursor(domain, before)
    val feed = held?.let { retry.retry { changes(it) } }
    if (feed is Outcome.Failure) return@takenOver feed
    val c = (feed as? Outcome.Success)?.data?.takeIf { !it.reset }
    val cursor = c?.cursor
    if (c != null && cursor != null) {
        Outcome.Success(area() != before || adoptChanges(domain, c.changed, c.removed, cursor, before, writes))
    } else {
        whole().mapData { area() != before || adoptSince(writes, domain, it.list, before, changesCursor = it.cursor) }
    }
}
