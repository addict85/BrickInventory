package ch.brickinventoryapp.datacollection

import ch.brickinventoryapp.contract.PriceAlertRequest
import ch.brickinventoryapp.contract.mapping.asView
import ch.brickinventoryapp.data.repository.caughtUp
import ch.brickinventoryapp.data.repository.mapData
import ch.brickinventoryapp.data.repository.promised
import ch.brickinventoryapp.data.repository.refreshPaged
import ch.brickinventoryapp.dataapi.collection.AlertRepository
import ch.brickinventoryapp.dataremote.api.SetsApi
import ch.brickinventoryapp.dataremote.client.safeCall
import ch.brickinventoryapp.dataremote.device.NetworkState.RetryPolicy
import ch.brickinventoryapp.model.domain.AlertDirection
import ch.brickinventoryapp.model.domain.AlertFetchView
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.PriceAlertView
import ch.brickinventoryapp.model.local.Local
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.offline.OfflineStore
import ch.brickinventoryapp.offline.OfflineStore.FollowUp
import ch.brickinventoryapp.offline.Slots
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import javax.inject.Inject
import javax.inject.Singleton

/** Price alerts via Retrofit; setting and deleting update the store. */
@Singleton
internal class AlertRepositoryImpl @Inject constructor(
    private val api: SetsApi,
    private val store: OfflineStore,
    private val retry: RetryPolicy,
) : AlertRepository {

    override suspend fun getPendingAlerts(since: String?): Outcome<AlertFetchView> =
        safeCall { api.getPendingAlerts(since) }
            .promised({ it.success }) { r -> AlertFetchView(r.alerts.map { it.asView() }, r.now) }

    override fun observeAlerts(setNumber: String?): Flow<Local<PriceAlertView>> =
        store.observe(Slots.PRICE_ALERTS).map { l -> l.copy(list = l.list.filter { setNumber == null || it.setNumber == setNumber }) }

    /** The area whose server said it has no BrickLink access; bound to it, or it would count for the next server too. */
    @Volatile
    private var withoutAccessIn: String? = null

    override suspend fun marketPricesArrive(): Boolean = withoutAccessIn.let { it == null || it != store.area() }

    /** The overview comes whole, without pages. */
    override suspend fun refreshAlerts(): Outcome<Unit> {
        val area = store.area()
        return store.refreshPaged(Slots.PRICE_ALERTS, { r -> r.alerts.map { it.asView() } }, { it.alerts.size }, retry) { _ ->
            safeCall { api.getAllAlerts() }.mapData { r -> r.also { withoutAccessIn = area.takeIf { r.bricklinkAccess == false } } }
        }
    }

    override suspend fun setPriceAlert(
        setNumber: String,
        direction: AlertDirection,
        threshold: Money,
        condition: Condition
    ): Outcome<Unit> =
        store.caughtUp({ r -> r.alert?.takeIf { r.success }?.let { FollowUp.AlertSet(it.asView()) } }) {
            safeCall {
                api.setPriceAlert(
                    setNumber,
                    PriceAlertRequest(direction = direction, threshold = threshold.asDouble(), condition = condition)
                )
            }
        }.promised({ it.success }) { }

    override suspend fun deletePriceAlert(setNumber: String, condition: Condition): Outcome<Unit> =
        store.caughtUp({ r -> FollowUp.AlertRemoved(setNumber, condition).takeIf { r.success } }) {
            safeCall { api.deletePriceAlert(setNumber, condition.identifier) }
        }.promised({ it.success }) { }
}
