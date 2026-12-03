package ch.brickinventoryapp.collection.ui.viewmodel

import ch.brickinventoryapp.collection.ui.WantedItemDetailUiState
import ch.brickinventoryapp.dataapi.catalog.CatalogRepository
import ch.brickinventoryapp.dataapi.collection.WantedRepository
import ch.brickinventoryapp.dataapi.finances.PriceHistoryRepository
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.state.ui.loadError
import ch.brickinventoryapp.uistate.Load
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import javax.inject.Inject

/**
 * What the detail of a watchlist item shows beyond the list: catalog data, the current
 * prices and their history. Three sources the list never needs; each answer shows as it
 * arrives, and the first failure is the one the detail reports.
 */
public class WantedItemDetail @Inject constructor(
    private val catalog: CatalogRepository,
    private val wantedList: WantedRepository,
    private val history: PriceHistoryRepository,
) {
    internal suspend fun load(setNumber: String, state: MutableStateFlow<WantedItemDetailUiState>) {
        var failure: Load.Failure? = null
        fun <T> taken(r: Outcome<T>): T? = when (r) {
            is Outcome.Success -> r.data
            is Outcome.Failure -> null.also { if (failure == null) failure = loadError(r) }
        }
        val detail = taken(catalog.getCatalogSetDetail(setNumber))
        state.update { it.copy(catalog = detail) }
        val prices = taken(wantedList.getWantedItemPrices(setNumber))
        state.update { it.copy(prices = prices) }
        val past = taken(history.getSetPriceHistory(setNumber))
        state.update { it.copy(history = past, fetch = failure ?: Load.Data(Unit)) }
    }
}
