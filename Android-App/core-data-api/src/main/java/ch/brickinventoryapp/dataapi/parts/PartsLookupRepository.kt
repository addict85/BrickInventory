package ch.brickinventoryapp.dataapi.parts

import ch.brickinventoryapp.model.domain.AccountSelection
import ch.brickinventoryapp.model.domain.CategoryView
import ch.brickinventoryapp.model.domain.ColorView
import ch.brickinventoryapp.model.domain.FilterColorView
import ch.brickinventoryapp.model.domain.PartInventory
import ch.brickinventoryapp.model.domain.PartialKey
import ch.brickinventoryapp.model.domain.PartsMetricsView
import ch.brickinventoryapp.model.domain.UsageView
import ch.brickinventoryapp.model.outcome.Outcome

/**
 * Questions about parts that only the server answers: key figures, the filter choices,
 * the colour catalogue, the stock per part and the sets a part is in. None of them is
 * kept in the store.
 */
public interface PartsLookupRepository {
    public suspend fun getPartsStats(accounts: AccountSelection? = null): Outcome<PartsMetricsView?>

    public suspend fun getPartsFilterColors(accounts: AccountSelection? = null): Outcome<List<FilterColorView>>

    public suspend fun getPartsCategories(accounts: AccountSelection? = null): Outcome<List<CategoryView>>

    /** The stock per requested part; what is missing has no entry. */
    public suspend fun getOwnedParts(
        parts: List<PartialKey>,
                              accounts: AccountSelection? = null
    ): Outcome<Map<PartialKey, PartInventory>>

    public suspend fun getSetsWithPart(
        partNumber: String,
        colorId: Int,
                               accounts: AccountSelection? = null
    ): Outcome<UsageView>

    public suspend fun getBrickColors(): Outcome<List<ColorView>>
}
