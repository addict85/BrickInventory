package ch.brickinventoryapp.dataapi.collection

import ch.brickinventoryapp.model.domain.MissingParts
import ch.brickinventoryapp.model.outcome.Outcome
import kotlinx.coroutines.flow.Flow

/** What is stored for a set. [owned]: the household holds it; [kept]: a list saved for it is stored. */
public data class StoredMissing(val owned: Boolean, val kept: Boolean, val missing: MissingParts = MissingParts())

/**
 * [count]: the pieces missing by a list the server does not have yet, null when it has every one. [saves] moves with
 * every list saved from here, also one so fast that nobody saw it wait: then the server's count is to be asked again.
 */
public data class UnsentMissing(val count: Int?, val saves: Int)

/**
 * What an owned set lacks, stored with the set and shared with the web app. Saved like every edit made here: on the
 * device first, sent now or from the outbox, the newest list of a set replacing the ones still waiting.
 */
public interface MissingPartsRepository {
    /** A list saved here that the server does not have yet comes before the server's. A server without the function keeps nothing. */
    public suspend fun load(setNumber: String): Outcome<StoredMissing>

    /** Replaces the whole list; empty means complete. A set that is gone meanwhile is no error. */
    public suspend fun save(setNumber: String, missing: MissingParts): Outcome<Unit>

    /** What of a set's list the server's count does not contain yet, for whoever shows that count. */
    public fun observeUnsent(setNumber: String): Flow<UnsentMissing>

    /** Fetches an owned set's parts once more; for a set whose import never came through. */
    public suspend fun importParts(setNumber: String): Outcome<Unit>
}
