package ch.brickinventoryapp.purchases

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
        acqId: Int,
        purchasePrice: Money? = null,
        condition: Condition? = null,
                          quantity: Int? = null,
        date: String? = null
    )
    public fun deleteAcquisition(setNumber: String, acqId: Int)
    public fun updateManualAcquisition(
        type: ItemKind,
        id: String,
        colorId: Int,
        acqId: Int,
        unitPrice: Money? = null,
        condition: Condition? = null,
        quantity: Int? = null,
        date: String? = null,
    )
    public fun deleteManualAcquisition(type: ItemKind, id: String, colorId: Int, acqId: Int)

    /** Delete with „undo“; without a snackbar offering it, delete right away. */
    public fun purchaseDeleteReserve(type: ItemKind, id: String, colorId: Int, acqId: Int): Unit =
        if (type == ItemKind.SET) deleteAcquisition(id, acqId) else deleteManualAcquisition(type, id, colorId, acqId)
    public fun changeAcquisitionOwner(
        type: ItemKind,
        id: String,
        colorId: Int,
        acqId: Int,
        toUserId: Int,
        onDone: (String?, Int, Int) -> Unit = { _, _, _ -> },
    )
    public fun setManualLocation(type: ItemKind, id: String, color: Int, location: String)
}
