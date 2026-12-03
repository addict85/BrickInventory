package ch.brickinventoryapp.dataapi.finances

import ch.brickinventoryapp.model.domain.PriceHistoryView
import ch.brickinventoryapp.model.domain.SetPriceView
import ch.brickinventoryapp.model.outcome.Outcome

/**
 * The price of one item and how it developed: what a detail or purchase screen shows
 * beside a single set, part or figure, not the value of the whole stock.
 */
public interface PriceHistoryRepository {
    public suspend fun getSetPrice(setNumber: String): Outcome<SetPriceView>

    public suspend fun getSetPriceHistory(setNumber: String): Outcome<PriceHistoryView>

    public suspend fun getPartPriceHistory(partNumber: String, colorId: Int): Outcome<PriceHistoryView>

    public suspend fun getFigPriceHistory(figNumber: String): Outcome<PriceHistoryView>
}
