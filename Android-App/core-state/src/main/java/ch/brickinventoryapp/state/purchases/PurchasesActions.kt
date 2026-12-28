package ch.brickinventoryapp.state.purchases

import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.ItemKind
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.NO_COLOR

/**
 * What the purchase and detail screens change about an entry's purchases.
 * The screens know only this interface; a test or a preview
 * supplies a fake instead of the ViewModel.
 */
public interface PurchasesActions {
    public fun loadAcquisitions(setNumber: String)
    public fun loadManualAcquisitions(type: ItemKind, id: String, colorId: Int = NO_COLOR)
    public fun updateAcquisition(
        setNumber: String,
        acquisitionId: Int,
        purchasePrice: Money? = null,
        condition: Condition? = null,
        quantity: Int? = null,
        date: String? = null
    )
    public fun deleteAcquisition(setNumber: String, acquisitionId: Int)
    public fun updateManualAcquisition(
        type: ItemKind,
        id: String,
        colorId: Int,
        acquisitionId: Int,
        unitPrice: Money? = null,
        condition: Condition? = null,
        quantity: Int? = null,
        date: String? = null,
    )
    public fun deleteManualAcquisition(type: ItemKind, id: String, colorId: Int, acquisitionId: Int)

    /** Delete with „undo“; without a snackbar offering it, delete right away. */
    public fun markPurchaseForDeletion(type: ItemKind, id: String, colorId: Int, acquisitionId: Int): Unit =
        if (type == ItemKind.SET) deleteAcquisition(id, acquisitionId) else deleteManualAcquisition(type, id, colorId, acquisitionId)
    public fun changeAcquisitionOwner(
        type: ItemKind,
        id: String,
        colorId: Int,
        acquisitionId: Int,
        toUserId: Int,
        onDone: (String?, Int, Int) -> Unit = { _, _, _ -> },
    )
    public fun setManualLocation(type: ItemKind, id: String, color: Int, location: String)
}
