package ch.brickinventoryapp.dataapi.collection

import ch.brickinventoryapp.model.domain.TrashItemView
import ch.brickinventoryapp.model.outcome.Outcome

/**
 * The server's trash, apart from the sets: it also holds manual parts and figures, and
 * nothing of it lives in the local store. SetsRepositoryImpl serves both.
 */
interface TrashRepository {
    /**
     * What the server's trash holds (sets, manual parts and figures, 30 days); only online,
     * the store never had the snapshots. Restoring changes the stock: the caller fetches it.
     */
    suspend fun trash(): Outcome<List<TrashItemView>>

    suspend fun restoreFromTrash(id: Int): Outcome<Unit>

    /** Gone for good; the stock is untouched, the item already left it when it was deleted. */
    suspend fun deleteFromTrash(id: Int): Outcome<Unit>

    /** Deletes every entry the caller may write; the number removed. */
    suspend fun emptyTrash(): Outcome<Int>
}
