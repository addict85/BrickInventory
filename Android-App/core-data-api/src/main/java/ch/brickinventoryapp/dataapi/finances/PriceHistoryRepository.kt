package ch.brickinventoryapp.dataapi.finances

import ch.brickinventoryapp.model.domain.PriceHistoryView
import ch.brickinventoryapp.model.domain.SetPriceView
import ch.brickinventoryapp.model.outcome.Outcome

/**
 * The price of one item and how it developed: what a detail or purchase screen shows
 * beside a single set, part or figure, not the value of the whole stock.
 */
interface PriceHistoryRepository {
    suspend fun getSetPrice(setNumber: String): Outcome<SetPriceView>

    suspend fun getSetPriceHistory(setNumber: String): Outcome<PriceHistoryView>

    suspend fun getPartPriceHistory(partNumber: String, colorId: Int): Outcome<PriceHistoryView>

    suspend fun getFigPriceHistory(figNumber: String): Outcome<PriceHistoryView>
}
