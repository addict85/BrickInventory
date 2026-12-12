package ch.brickinventoryapp.collection.ui.viewmodel

import ch.brickinventoryapp.collection.ui.PriceAlarmInput
import ch.brickinventoryapp.collection.ui.SetDetailUiState
import ch.brickinventoryapp.dataapi.account.AcquisitionsRepository
import ch.brickinventoryapp.dataapi.catalog.SetCatalogRepository
import ch.brickinventoryapp.dataapi.collection.AlarmRepository
import ch.brickinventoryapp.dataapi.finances.PriceHistoryRepository
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.state.ui.loadError
import ch.brickinventoryapp.uistate.Load
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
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
    private val alerts: AlarmRepository,
) {
    /** [owners]: the set's owners, whose storage locations the location field suggests. */
    internal suspend fun detail(setNumber: String, state: MutableStateFlow<SetDetailUiState>, owners: (List<Int>) -> Unit) {
        state.update { it.copy(detailFetch = Load.Loads) }
        when (val r = catalog.getSetDetail(setNumber)) {
            is Outcome.Success -> {
                state.update { it.copy(setDetail = r.data, detailFetch = Load.Data(Unit)) }
                owners(r.data?.owners.orEmpty().map { it.id })
            }
            is Outcome.Failure -> state.update { it.copy(detailFetch = loadError(r)) }
        }
    }

    internal suspend fun price(setNumber: String, state: MutableStateFlow<SetDetailUiState>) {
        state.update { it.copy(priceFetch = Load.Loads) }
        when (val r = prices.getSetPrice(setNumber)) {
            is Outcome.Success -> state.update { it.copy(setPrice = r.data, priceFetch = Load.Data(Unit)) }
            is Outcome.Failure -> state.update { it.copy(priceFetch = loadError(r)) }
        }
    }

    internal suspend fun history(setNumber: String, state: MutableStateFlow<SetDetailUiState>) {
        state.update { it.copy(historyFetch = Load.Loads) }
        when (val r = prices.getSetPriceHistory(setNumber)) {
            is Outcome.Success -> state.update { it.copy(priceHistory = r.data, historyFetch = Load.Data(Unit)) }
            is Outcome.Failure -> state.update { it.copy(historyFetch = loadError(r)) }
        }
    }

    internal suspend fun purchases(setNumber: String, state: MutableStateFlow<SetDetailUiState>) {
        state.update { it.copy(purchasesFetch = Load.Loads) }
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
        state.update { it.copy(priceAlarms = list) }
    }

    /** Setting an alert goes to the same alerts the section shows. */
    internal fun alarmInput(
        scope: CoroutineScope,
        report: (String?) -> Unit,
        describe: (Outcome.Failure) -> String?,
                            saved: (setNumber: String) -> Unit
    ) =
        PriceAlarmInput(scope = scope, alerts = alerts, report = report, describe = describe, saved = saved)
}
