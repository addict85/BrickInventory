package ch.brickinventoryapp.dataapi.parts

import ch.brickinventoryapp.model.domain.AccountSelection
import ch.brickinventoryapp.model.domain.LocationEntryView
import ch.brickinventoryapp.model.domain.LocationView
import ch.brickinventoryapp.model.domain.StockLocationView
import ch.brickinventoryapp.model.local.Local
import ch.brickinventoryapp.model.outcome.Outcome
import kotlinx.coroutines.flow.Flow

/**
 * The storage locations: the filter, the suggestions in the capture dialogs and their
 * management. Sets, parts and figures all name them, so they are not a part of the parts.
 */
public interface StorageLocationsRepository {
    public suspend fun getLocations(accounts: AccountSelection? = null): Outcome<List<LocationView>>

    /** The own supply of storage locations including default from the store; [refreshLocationStock] fills it. */
    public fun observeLocationStock(): Flow<Local<StockLocationView>>

    public suspend fun refreshLocationStock(): Outcome<Unit>

    /**
     * The supply of other owners — suggestions for the set of a sub-account. A
     * question per set, not a list of the account, hence not in the store.
     */
    public suspend fun getLocationStock(owner: List<Int>): Outcome<List<LocationEntryView>>

    public suspend fun createLocation(name: String): Outcome<Unit>

    /** [old]: the previous name — it stands on sets, parts and figures and gets the new name there afterwards. */
    public suspend fun renameLocation(id: Int, old: String, name: String): Outcome<Unit>

    public suspend fun deleteLocation(id: Int): Outcome<Unit>

    public suspend fun setLocationDefault(id: Int?): Outcome<Unit>
}
