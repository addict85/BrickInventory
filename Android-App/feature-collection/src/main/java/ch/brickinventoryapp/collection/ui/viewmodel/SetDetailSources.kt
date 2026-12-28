package ch.brickinventoryapp.collection.ui.viewmodel

import ch.brickinventoryapp.collection.ui.PriceAlertInput
import ch.brickinventoryapp.collection.ui.SetDetailUiState
import ch.brickinventoryapp.dataapi.account.AcquisitionsRepository
import ch.brickinventoryapp.dataapi.catalog.SetCatalogRepository
import ch.brickinventoryapp.dataapi.collection.AlertRepository
import ch.brickinventoryapp.dataapi.collection.MissingPartsRepository
import ch.brickinventoryapp.dataapi.collection.UnsentMissing
import ch.brickinventoryapp.dataapi.finances.PriceHistoryRepository
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.state.ui.loadError
import ch.brickinventoryapp.state.ui.viewmodel.PendingInput
import ch.brickinventoryapp.uistate.Load
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import javax.inject.Inject

/**
 * The set detail's sections beyond the stock: catalog detail, price, price history, purchases
 * and price alerts. Each section loads on its own and records its own state, so one failing
 * fetch leaves the others standing; the ViewModel decides when a section loads.
 */
public class SetDetailSources @Inject constructor(
    private val catalog: SetCatalogRepository,
    private val prices: PriceHistoryRepository,
    private val purchases: AcquisitionsRepository,
    private val alerts: AlertRepository,
    private val missing: MissingPartsRepository,
) {
    /** [owners]: the set's owners, whose storage locations the location field suggests. */
    internal suspend fun detail(setNumber: String, state: MutableStateFlow<SetDetailUiState>, owners: (List<Int>) -> Unit) {
        state.update { it.copy(detailFetch = Load.Loading) }
        when (val r = catalog.getSetDetail(setNumber)) {
            is Outcome.Success -> {
                state.update { it.copy(setDetail = r.data, detailFetch = Load.Data(Unit)) }
                owners(r.data?.owners.orEmpty().map { it.id })
            }
            is Outcome.Failure -> state.update { it.copy(detailFetch = loadError(r)) }
        }
    }

    /**
     * Keeps the count of missing parts on what was typed in the build list while the server does not have it yet;
     * [arrived] once it does, because the household's view may count a different copy.
     */
    internal suspend fun missingParts(setNumber: String, state: MutableStateFlow<SetDetailUiState>, arrived: suspend () -> Unit) {
        var before: UnsentMissing? = null
        // With the detail too: an answer that was already on its way would bring the old count back.
        combine(missing.observeUnsent(setNumber), state.map { it.setDetail }.distinctUntilChanged()) { now, _ -> now }.collect { now ->
            val count = now.count
            if (count != null) {
                state.update { it.copy(setDetail = it.setDetail?.copy(missingParts = count)) }
            } else if (before != null && before != now) {
                arrived()
            }
            before = now
        }
    }

    internal suspend fun price(setNumber: String, state: MutableStateFlow<SetDetailUiState>) {
        state.update { it.copy(priceFetch = Load.Loading) }
        when (val r = prices.getSetPrice(setNumber)) {
            is Outcome.Success -> state.update { it.copy(setPrice = r.data, priceFetch = Load.Data(Unit)) }
            is Outcome.Failure -> state.update { it.copy(priceFetch = loadError(r)) }
        }
    }

    internal suspend fun history(setNumber: String, state: MutableStateFlow<SetDetailUiState>) {
        state.update { it.copy(historyFetch = Load.Loading) }
        when (val r = prices.getSetPriceHistory(setNumber)) {
            is Outcome.Success -> state.update { it.copy(priceHistory = r.data, historyFetch = Load.Data(Unit)) }
            is Outcome.Failure -> state.update { it.copy(historyFetch = loadError(r)) }
        }
    }

    internal suspend fun purchases(setNumber: String, state: MutableStateFlow<SetDetailUiState>) {
        state.update { it.copy(purchasesFetch = Load.Loading) }
        when (val r = purchases.getAcquisitions(setNumber)) {
            is Outcome.Success -> state.update {
                it.copy(
                    acquisitions = r.data.purchases,
                    acquisitionTotals = r.data.sums,
                    purchasesFetch = Load.Data(Unit)
                )
            }
            is Outcome.Failure -> state.update { it.copy(purchasesFetch = loadError(r)) }
        }
    }

    internal suspend fun priceAlerts(setNumber: String, state: MutableStateFlow<SetDetailUiState>) {
        alerts.refreshAlerts()
        val list = alerts.observeAlerts(setNumber).first().list
        state.update { it.copy(priceAlerts = list) }
    }

    /** Setting an alert goes to the same alerts the section shows. */
    internal fun alertInput(
        input: PendingInput,
        report: (String?) -> Unit,
        describe: (Outcome.Failure) -> String?,
        saved: (setNumber: String) -> Unit
    ) =
        PriceAlertInput(input = input, alerts = alerts, report = report, describe = describe, saved = saved)
}
