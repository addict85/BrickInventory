package ch.brickinventoryapp.data.repository

import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.offline.Domain
import ch.brickinventoryapp.offline.OfflineStore
import ch.brickinventoryapp.offline.adoptSince
import ch.brickinventoryapp.offline.writes

/**
 * Runs [fetch] until the store took its list over (true): again when a change went into the stored list while it was on
 * its way ([adoptSince]). After [FETCHES] attempts the stored list stays, which holds those changes; its old tags bring
 * the next refresh the whole list.
 */
internal suspend fun <T : Any> OfflineStore.takenOver(
    domain: Domain<T>,
    fetch: suspend (area: String, since: Long) -> Outcome<Boolean>,
): Outcome<Unit> {
    val before = area() ?: return Outcome.Success(Unit)
    repeat(FETCHES) {
        val r = fetch(before, writes(before, domain.kind))
        if (r is Outcome.Failure) return r
        if ((r as Outcome.Success).data) return Outcome.Success(Unit)
    }
    return Outcome.Success(Unit)
}

/** Writes come singly, by hand: a second fetch nearly always lands, a third covers a person tapping on. */
private const val FETCHES = 3
