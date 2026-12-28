package ch.brickinventoryapp.dataapi.collection

import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.EntryRequest
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.SetRecorded
import ch.brickinventoryapp.model.domain.SetSort
import ch.brickinventoryapp.model.domain.SetView
import ch.brickinventoryapp.model.domain.StepUpProof
import ch.brickinventoryapp.model.domain.TrashItemView
import ch.brickinventoryapp.model.local.Local
import ch.brickinventoryapp.model.outcome.Outcome
import kotlinx.coroutines.flow.Flow

/**
 * The set stock: the gallery in the store and what changes it. Wishlist,
 * price alerts, catalog information and files each have their own repository —
 * a screen depends only on what it needs.
 */
public interface SetsRepository : SetLookup {
    /** Set numbers with a change still waiting for the server — the tile says „wartet“. */
    public fun observeWaiting(): kotlinx.coroutines.flow.Flow<Set<String>>

    public suspend fun addSet(
        setNumber: String,
        quantity: Int = 1,
        purchasePrice: Money? = null,
        condition: Condition? = null,
        ownerUserId: Int? = null,
        storage: String? = null
    ): Outcome<SetRecorded>

    /** Like [addSet], with purchase currency and date ([EntryRequest]). */
    public suspend fun addSet(request: EntryRequest): Outcome<SetRecorded> =
        addSet(request.setNumber, request.quantity, request.purchasePrice, request.condition, request.owner, request.storageLocation)

    public suspend fun setQuantity(
        setNumber: String,
        quantity: Int,
        purchasePrice: Money? = null,
        condition: Condition? = null,
    ): Outcome<Int?>

    public suspend fun changeQuantityBy(setNumber: String, step: Int): Outcome<Int?>

    public suspend fun deleteSet(setNumber: String): Outcome<Unit>

    /**
     * The gallery from the store by search, theme and storage location, sorted as on the
     * server — the source of the display; [refreshSets] fills it. The view over
     * selected accounts is its own read model (AccountView).
     */
    public fun observeSets(
        search: String? = null,
        theme: String? = null,
        storageLocation: String? = null,
        sort: SetSort? = null
    ): Flow<Local<SetView>>

    /** All pages of the unfiltered gallery into the store; the store is shown. */
    public suspend fun refreshSets(): Outcome<Unit>

    public suspend fun moveSet(
        setNumber: String,
        fromUserId: Int?,
        toUserId: Int,
        acquisitionIds: List<Int>? = null
    ): Outcome<Unit>

    /** Set the storage location of a set. Empty text deletes it. */
    public suspend fun setSetStorage(setNumber: String, location: String): Outcome<Unit>

    /**
     * The server's trash: it also holds manual parts and figures, and nothing of it lives in the
     * local store. Nested and served by the same implementation; on its own the set interface
     * stays below detekt's limit of eleven functions.
     */
    public interface Trash {
        /**
         * What the server's trash holds (sets, manual parts and figures, 30 days); only online,
         * the store never had the snapshots. Restoring changes the stock: the caller fetches it.
         */
        public suspend fun trash(): Outcome<List<TrashItemView>>

        public suspend fun restoreFromTrash(id: Int): Outcome<Unit>

        /** Gone for good; the stock is untouched, the item already left it when it was deleted. Step-up as for [emptyTrash]. */
        public suspend fun deleteFromTrash(id: Int, proof: StepUpProof): Outcome<Unit>

        /** Deletes every entry the caller may write; the number removed. [proof] may be empty: the server says when it wants one. */
        public suspend fun emptyTrash(proof: StepUpProof): Outcome<Int>

        /** Every own set, manual part and figure into the trash (restorable); how many went. Step-up as for [emptyTrash]. */
        public suspend fun deleteOwnInventory(proof: StepUpProof): Outcome<Int>
    }
}

/** One set from the gallery's store, for a screen that shows only it: the store reads its row, not the list. */
public interface SetLookup {
    /** The set as the gallery shows it; null while the store has no row for it. */
    public fun observeSet(setNumber: String): Flow<SetView?>
}
