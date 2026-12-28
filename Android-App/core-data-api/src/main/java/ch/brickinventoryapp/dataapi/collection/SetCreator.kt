package ch.brickinventoryapp.dataapi.collection

import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.EntryRequest
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.SetRecorded
import kotlinx.coroutines.flow.Flow

/**
 * Create a set and follow the server's steps along the way. On the device
 * via the event stream ([SetCreateSseClient]); the interface lets
 * adding be checked without network and settings.
 */
public interface SetCreator {
    public fun create(
        setNumber: String,
        quantity: Int,
        purchasePrice: Money?,
        condition: Condition?,
        ownerUserId: Int?,
        storage: String? = null,
    ): Flow<SetCreateStep>

    /** With purchase currency and date; a creator that does not know them sends without. */
    public fun create(request: EntryRequest): Flow<SetCreateStep> =
        create(request.setNumber, request.quantity, request.purchasePrice, request.condition, request.owner, request.storageLocation)
}

/** What the server reports during creation; the last step is Done, Failure or NoConnection. */
public sealed class SetCreateStep {
    public data class MasterData(val name: String?) : SetCreateStep()
    public object Image : SetCreateStep()
    public object FastDone : SetCreateStep()
    public data class Done(val outcome: SetRecorded) : SetCreateStep()

    /** The server's sentence; empty: the stream broke off, whether the set was created is open. */
    public data class Failure(val message: String) : SetCreateStep()

    /** No connection established — the request never reached the server. */
    public object NoConnection : SetCreateStep()
}
