package ch.brickinventoryapp.datacollection

import ch.brickinventoryapp.contract.GenericResponse
import ch.brickinventoryapp.contract.WantedItem
import ch.brickinventoryapp.contract.WantedItemOwnerRequest
import ch.brickinventoryapp.contract.WantedItemReply
import ch.brickinventoryapp.contract.WantedItemTakeoverRequest
import ch.brickinventoryapp.contract.mapping.asView
import ch.brickinventoryapp.data.repository.asRequest
import ch.brickinventoryapp.data.repository.caughtUp
import ch.brickinventoryapp.data.repository.mapData
import ch.brickinventoryapp.data.repository.promised
import ch.brickinventoryapp.data.repository.refreshTagged
import ch.brickinventoryapp.data.repository.wantedOrder
import ch.brickinventoryapp.data.repository.withoutContent
import ch.brickinventoryapp.data.repository.write
import ch.brickinventoryapp.dataapi.collection.WantedRepository
import ch.brickinventoryapp.dataremote.api.SetsApi
import ch.brickinventoryapp.dataremote.client.safeCall
import ch.brickinventoryapp.dataremote.device.NetworkState.RetryPolicy
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.EntryRequest
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.WantedItemPricesView
import ch.brickinventoryapp.model.domain.WantedItemView
import ch.brickinventoryapp.model.domain.WantedRequest
import ch.brickinventoryapp.model.domain.WantedSort
import ch.brickinventoryapp.model.local.Local
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.offline.Editing
import ch.brickinventoryapp.offline.FilterColumns
import ch.brickinventoryapp.offline.OfflineStore
import ch.brickinventoryapp.offline.OfflineStore.FollowUp
import ch.brickinventoryapp.offline.Slots
import kotlinx.coroutines.flow.Flow
import javax.inject.Inject
import javax.inject.Singleton

/** The wishlist via Retrofit and store. */
@Singleton
internal class WantedRepositoryImpl @Inject constructor(
    private val api: SetsApi,
    private val store: OfflineStore,
    private val retry: RetryPolicy,
) : WantedRepository {

    override fun observeWanted(search: String?, condition: Condition?, sort: WantedSort?): Flow<Local<WantedItemView>> {
        val filter = FilterColumns(searchText = search?.ifBlank { null }, condition = condition?.identifier)
        return store.observe(Slots.WANTED_LIST, filter, wantedOrder(sort))
    }

    /** The wishlist comes whole, without pages: the total is the length of the response. */
    override suspend fun refreshWanted(): Outcome<Unit> =
        store.refreshTagged(Slots.WANTED_LIST, { r -> r.item.map { it.asView() } }, { it.item.size }, retry) { _, tag ->
            api.getWantedList(null, null, null, null, tag = tag)
        }

    override suspend fun createWantedItem(
        setNumber: String,
        condition: Condition,
        ownerUserId: Int?
    ): Outcome<Boolean> {
        val request = WantedRequest(setNumber, condition, ownerUserId)
        val body = request.asRequest()
        return store.write(Editing.CreateWantedItem(request), {
            WantedItemReply(
                success = true,
                wasNew = true,
                item = WantedItem(
                    themeId = null, setNumber = setNumber, condition = condition, createdAt = "",
                    userId = ownerUserId ?: 0, name = null, year = null, numParts = null, imageUrl = null, imageLocal = null,
                    marketPrice = null, currency = CurrencyCode.NONE, owned = false, alarm = null, priceComparisonUrl = null
                )
            )
        }, ::refreshWanted) { key -> safeCall { api.createWantedItem(body, key) } }.mapData { it.wasNew }
    }

    override suspend fun moveWantedItem(
        setNumber: String,
        condition: Condition,
        fromId: Int,
        toId: Int
    ): Outcome<Boolean> =
        store.caughtUp({ r -> FollowUp.WantedItemMoved(setNumber, condition, fromId, toId).takeIf { r.success } }) {
            safeCall { api.moveWantedItem(setNumber, condition.identifier, WantedItemOwnerRequest(ownerUserId = fromId, newOwner = toId)) }
        }.promised({ it.success }) { it.merged }

    override suspend fun deleteWantedItem(
        setNumber: String,
        condition: Condition,
        ownerUserId: Int?
    ): Outcome<Unit> =
        store.write(
            Editing.DeleteWantedItem(setNumber, condition, ownerUserId),
            { GenericResponse(success = true) },
            ::refreshWanted
        ) { key ->
            safeCall { api.deleteWantedItem(setNumber, condition.identifier, ownerUserId, key) }
        }.withoutContent()

    override suspend fun getWantedItemPrices(setNumber: String): Outcome<WantedItemPricesView> =
        safeCall { api.getWantedItemPrices(setNumber) }.promised({ it.success }, { null }) { it.asView() }

    override suspend fun adoptWantedItem(
        setNumber: String,
        condition: Condition,
        quantity: Int,
        purchasePrice: Money?,
        recordedAs: Condition?,
        ownerUserId: Int?,
        storage: String?
    ): Outcome<Boolean> {
        val request = EntryRequest(
            setNumber = setNumber,
            quantity = quantity,
            purchasePrice = purchasePrice,
            condition = recordedAs ?: condition,
            owner = ownerUserId,
            storageLocation = storage
        )
        return store.caughtUp({ r -> FollowUp.WantedItemAdopted(setNumber, condition, ownerUserId, request).takeIf { r.success } }) {
            safeCall {
                api.adoptWantedItem(
                    setNumber,
                    condition.identifier,
                    WantedItemTakeoverRequest(
                        quantity = quantity,
                        purchasePrice = purchasePrice?.asDouble(),
                        condition = recordedAs,
                        ownerUserId = ownerUserId,
                        storage = storage
                    )
                )
            }
        }.mapData { it.action == "exists" }
    }
}
