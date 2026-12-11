package ch.brickinventoryapp.dataapi.parts

import ch.brickinventoryapp.model.data.SparePartChoice
import ch.brickinventoryapp.model.domain.CategoryChoice
import ch.brickinventoryapp.model.domain.ColorPicker
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.ManualPartView
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.NO_COLOR
import ch.brickinventoryapp.model.domain.PartView
import ch.brickinventoryapp.model.domain.Recorded
import ch.brickinventoryapp.model.local.Local
import ch.brickinventoryapp.model.outcome.Outcome
import kotlinx.coroutines.flow.Flow

/**
 * The parts stock and its edits here; lookups and storage locations through the narrower
 * interfaces it joins. An interface so that ViewModels and tests do not depend on the
 * implementation with Retrofit and store (PartsRepositoryImpl).
 */
public interface PartsRepository : PartsLookupRepository, StorageLocationsRepository {
    /**
     * The parts from the store by search, color, category and spare parts; [refreshParts]
     * fills them. Account, storage location and „In Sets“ are computed only by the server: AccountView.
     */
    public fun observeParts(
        search: String? = null,
        color: ColorPicker = ColorPicker.All,
        category: CategoryChoice = CategoryChoice.All,
                       spareParts: SparePartChoice = SparePartChoice.ALL
    ): Flow<Local<PartView>>

    public fun observeManualParts(search: String? = null): Flow<Local<ManualPartView>>

    /** All pages of the parts and the manual parts into the store; the store is shown. */
    public suspend fun refreshParts(): Outcome<Unit>

    /** Only the manual parts — where the others come from the AccountView. */
    public suspend fun refreshManualParts(): Outcome<Unit>

    /** The location as the server saved it; null means none. */
    public suspend fun setPartStorage(partNumber: String, colorId: Int, location: String): Outcome<String?>

    public suspend fun addPart(
        partNumber: String,
        colorId: Int = NO_COLOR,
        colorName: String? = null,
        colorHex: String? = null,
                         quantity: Int = 1,
        unitPrice: Money? = null,
                         condition: Condition? = null,
        ownerUserId: Int? = null,
                         storage: String? = null
    ): Outcome<Recorded>

    public suspend fun updatePart(
        partNumber: String,
        colorId: Int,
        quantity: Int,
        unitPrice: Money?,
        condition: Condition? = null,
        owner: Int? = null,
    ): Outcome<Unit>

    public suspend fun deletePart(partNumber: String, colorId: Int, owner: Int? = null): Outcome<Unit>

    public suspend fun setPartColor(
        partNumber: String,
        colorId: Int,
        newColor: Int,
                             colorName: String? = null,
        colorHex: String? = null,
                             owner: Int? = null
    ): Outcome<Unit>
}
