package ch.brickinventoryapp.dataapi.account

import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.PurchaseChange
import ch.brickinventoryapp.model.domain.PurchaseCorrection
import ch.brickinventoryapp.model.domain.PurchasesView
import ch.brickinventoryapp.model.outcome.Outcome

/**
 * The single purchases behind a set, part or figure: listed, corrected, deleted. The
 * purchase screens need these and nothing of members or invitations.
 */
public interface AcquisitionsRepository {
    public suspend fun getAcquisitions(setNumber: String): Outcome<PurchasesView>

    public suspend fun updateAcquisition(
        setNumber: String,
        acqId: Int,
        purchasePrice: Money? = null,
                                  condition: Condition? = null,
        quantity: Int? = null,
        date: String? = null,
                                  ownerUserId: Int? = null
    ): Outcome<PurchaseChange>

    public suspend fun deleteAcquisition(setNumber: String, acqId: Int): Outcome<PurchaseChange>

    public suspend fun getPartAcquisitions(partNumber: String, colorId: Int): Outcome<PurchasesView>

    public suspend fun updatePartAcquisition(
        partNumber: String,
        colorId: Int,
        id: Int,
        correction: PurchaseCorrection,
    ): Outcome<PurchaseChange>

    public suspend fun deletePartAcquisition(partNumber: String, colorId: Int, id: Int): Outcome<Unit>

    public suspend fun getFigAcquisitions(figNumber: String): Outcome<PurchasesView>

    public suspend fun updateFigAcquisition(figNumber: String, id: Int, correction: PurchaseCorrection): Outcome<PurchaseChange>

    public suspend fun deleteFigAcquisition(figNumber: String, id: Int): Outcome<Unit>
}
