package ch.brickinventoryapp.catalog.ui.viewmodel

import ch.brickinventoryapp.catalog.ui.WantedRequest
import ch.brickinventoryapp.dataapi.alarm.AlarmInput
import ch.brickinventoryapp.dataapi.collection.AlarmRepository
import ch.brickinventoryapp.dataapi.collection.WantedRepository
import ch.brickinventoryapp.model.domain.WantedItemView
import ch.brickinventoryapp.model.outcome.Outcome
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import javax.inject.Inject

/**
 * A catalog set on the watchlist, with its price alert: the detail shows the item and creates
 * it without knowing the collection. Watchlist and alert together, because the alert is only
 * set once the item exists.
 */
internal class WantedTracking @Inject constructor(
    private val wantedList: WantedRepository,
    private val alerts: AlarmRepository,
) {
    /** The watchlist item for [setNumber] from the watchlist cache; null as long as the set isn't on it. */
    fun item(setNumber: String): Flow<WantedItemView?> =
        wantedList.observeWanted().map { l -> l.list.firstOrNull { it.setNumber == setNumber } }

    /** Onto the watchlist, and with a threshold the price alert right along; true if the item is new. */
    suspend fun track(w: WantedRequest): Outcome<Boolean> {
        val r = wantedList.createWantedItem(w.setNumber, w.condition, w.account)
        if (r is Outcome.Success) AlarmInput.number(w.thresholdRaw)?.let { alerts.setPriceAlarm(w.setNumber, w.direction, it, w.condition) }
        return r
    }

    /** The watchlist into the cache, so [item] knows it. */
    suspend fun refresh() = wantedList.refreshWanted()
}
