package ch.brickinventoryapp.datacollection

import ch.brickinventoryapp.contract.AddSetResponse
import ch.brickinventoryapp.contract.MoveSetRequest
import ch.brickinventoryapp.contract.QuantityChanged
import ch.brickinventoryapp.contract.SetsResponse
import ch.brickinventoryapp.contract.StorageRequest
import ch.brickinventoryapp.contract.UpdateQuantityRequest
import ch.brickinventoryapp.contract.mapping.asView
import ch.brickinventoryapp.data.repository.ListChanges
import ch.brickinventoryapp.data.repository.WholeList
import ch.brickinventoryapp.data.repository.allPages
import ch.brickinventoryapp.data.repository.asRequest
import ch.brickinventoryapp.data.repository.caughtUp
import ch.brickinventoryapp.data.repository.done
import ch.brickinventoryapp.data.repository.mapData
import ch.brickinventoryapp.data.repository.promised
import ch.brickinventoryapp.data.repository.refreshByChanges
import ch.brickinventoryapp.data.repository.setOrder
import ch.brickinventoryapp.data.repository.write
import ch.brickinventoryapp.dataapi.collection.SetsRepository
import ch.brickinventoryapp.datacollection.stream.asRecorded
import ch.brickinventoryapp.dataremote.api.GALLERY_PAGE_SIZE
import ch.brickinventoryapp.dataremote.api.SetsApi
import ch.brickinventoryapp.dataremote.api.adoptGalleryRow
import ch.brickinventoryapp.dataremote.api.asRequest
import ch.brickinventoryapp.dataremote.api.galleryRow
import ch.brickinventoryapp.dataremote.client.safeCall
import ch.brickinventoryapp.dataremote.device.NetworkState.RetryPolicy
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.EntryRequest
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.SetRecorded
import ch.brickinventoryapp.model.domain.SetSort
import ch.brickinventoryapp.model.domain.SetView
import ch.brickinventoryapp.model.domain.StepUpProof
import ch.brickinventoryapp.model.domain.TrashItemView
import ch.brickinventoryapp.model.local.Local
import ch.brickinventoryapp.model.local.StockKind
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.offline.Editing
import ch.brickinventoryapp.offline.FilterColumns
import ch.brickinventoryapp.offline.OfflineStore
import ch.brickinventoryapp.offline.OfflineStore.FollowUp
import ch.brickinventoryapp.offline.Slots
import ch.brickinventoryapp.offline.serialized
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import javax.inject.Inject
import javax.inject.Singleton

/** The set stock via Retrofit and store; the common fetch logic stands in Fetch.kt. */
@Singleton
internal class SetsRepositoryImpl @Inject constructor(
    private val api: SetsApi,
    private val store: OfflineStore,
    private val retry: RetryPolicy,
) : SetsRepository, SetsRepository.Trash {

    override suspend fun addSet(
        setNumber: String,
        quantity: Int,
        purchasePrice: Money?,
        condition: Condition?,
        ownerUserId: Int?,
        storage: String?
    ): Outcome<SetRecorded> =
        addSet(
            EntryRequest(
                setNumber = setNumber,
                quantity = quantity,
                purchasePrice = purchasePrice,
                condition = condition,
                owner = ownerUserId,
                storageLocation = storage
            )
        )

    override suspend fun addSet(request: EntryRequest): Outcome<SetRecorded> = store.serialized {
        val setNumber = request.setNumber
        val body = request.asRequest()
        val before = store.area()
        var row: SetView? = null
        val r = store.write(
            Editing.RecordSet(request),
            { AddSetResponse(success = true, action = "gepuffert", setNumber = setNumber) },
            ::refreshSets
        ) { key ->
            safeCall { api.addSet(body, key) }.also { a ->
                if (a is Outcome.Success && a.data.success) row = api.galleryRow(a.data.setNumber)
            }
        }
        if (r is Outcome.Success && !r.buffered) row?.let { store.adoptGalleryRow(it, before, replaces = setNumber) }
        r.promised({ it.success }) { it.asRecorded() }
    }

    override suspend fun setQuantity(setNumber: String, quantity: Int, purchasePrice: Money?, condition: Condition?): Outcome<Int?> =
        // The server may cap (foreign copies stay): its number applies.
        store.caughtUp({ r -> FollowUp.SetQuantitySet(setNumber, r.quantity ?: quantity).takeIf { r.success } }) {
            safeCall {
                api.updateSetQuantity(
                    setNumber,
                    UpdateQuantityRequest(
                        quantity = quantity,
                        quantityDelta = null,
                        purchasePrice = purchasePrice?.asDouble(),
                        condition = condition
                    )
                )
            }
        }.promised({ it.success }) { it.quantity }

    /** Change the quantity by [step]; the server computes under the stock lock. */
    override suspend fun changeQuantityBy(setNumber: String, step: Int): Outcome<Int?> =
        store.write(
            Editing.SetQuantity(setNumber, step),
            { QuantityChanged(success = true, quantity = null) },
            ::refreshSets
        ) { key ->
            safeCall { api.updateSetQuantity(setNumber, UpdateQuantityRequest(quantityDelta = step), key) }
        }.promised({ it.success }) { it.quantity }

    /** Delete only online: the server's trash decides what comes back. */
    override suspend fun deleteSet(setNumber: String): Outcome<Unit> =
        store.caughtUp({ r -> FollowUp.SetRemoved(setNumber).takeIf { r.success } }) { safeCall { api.deleteSet(setNumber) } }.done()

    /** The gallery from the store, by the display's filters; also changes through things edited offline. */
    override fun observeWaiting(): Flow<Set<String>> = store.queue.items().map { l ->
        l.map { it.editing }.filter { it.kind == StockKind.SETS }.map { it.target }.toSet()
    }

    override fun observeSets(search: String?, theme: String?, storageLocation: String?, sort: SetSort?): Flow<Local<SetView>> =
        store.observe(
            Slots.SETS,
            FilterColumns(
                searchText = search?.ifBlank { null },
                theme = theme?.ifBlank { null },
                storageLocation = storageLocation?.ifBlank { null }
            ),
            setOrder(sort)
        )

    override fun observeSet(setNumber: String): Flow<SetView?> = store.observeOne(Slots.SETS, setNumber)

    /** With a held cursor one call for what changed; the gallery's pages only the first time or after a reset. */
    override suspend fun refreshSets(): Outcome<Unit> =
        store.refreshByChanges(Slots.SETS, retry, ::setsChangedSince, ::wholeSetList)

    private suspend fun setsChangedSince(since: String): Outcome<ListChanges<SetView>> =
        safeCall { api.getSetsChanges(since) }.mapData { r -> ListChanges(r.reset, r.cursor, r.sets.map { it.asView() }, r.removed) }

    private suspend fun wholeSetList(): Outcome<WholeList<SetView>> {
        var cursor: String? = null
        val all = allPages({ r: SetsResponse -> r.sets.map { it.asView() } }, Slots.SETS.key, { it.total }, retry) { page ->
            safeCall { api.getSets(null, null, null, null, page, GALLERY_PAGE_SIZE, changes = "1") }
                .also { r -> if (page == 1 && r is Outcome.Success) cursor = r.data.changesCursor }
        }
        return all.mapData { WholeList(it, cursor) }
    }

    override suspend fun moveSet(
        setNumber: String,
        fromUserId: Int?,
        toUserId: Int,
        acquisitionIds: List<Int>?
    ): Outcome<Unit> =
        store.caughtUp({ r -> FollowUp.SetMoved(setNumber, fromUserId, toUserId, acquisitionIds == null).takeIf { r.success } }) {
            safeCall {
                api.moveSet(
                    setNumber,
                    MoveSetRequest(fromUserId = fromUserId, toUserId = toUserId, acquisitionIds = acquisitionIds)
                )
            }
        }.promised({ it.success }) { }

    override suspend fun setSetStorage(setNumber: String, location: String): Outcome<Unit> =
        store.caughtUp({ r -> FollowUp.SetLocation(setNumber, r.storage).takeIf { r.success } }) {
            safeCall { api.setSetStorage(setNumber, StorageRequest(storage = location)) }
        }.promised({ it.success }) { }

    override suspend fun trash(): Outcome<List<TrashItemView>> =
        safeCall { api.getTrash() }.mapData { r -> r.entries.map { it.asView() } }

    override suspend fun restoreFromTrash(id: Int): Outcome<Unit> =
        safeCall { api.restoreFromTrash(id) }.promised({ it.success }) { }

    override suspend fun deleteFromTrash(id: Int, proof: StepUpProof): Outcome<Unit> =
        safeCall { api.deleteFromTrash(id, proof.asRequest()) }.promised({ it.success }) { }

    override suspend fun emptyTrash(proof: StepUpProof): Outcome<Int> =
        safeCall { api.emptyTrash(proof.asRequest()) }.promised({ it.success }) { it.removed }

    override suspend fun deleteOwnInventory(proof: StepUpProof): Outcome<Int> =
        safeCall { api.deleteOwnInventory(proof.asRequest()) }.promised({ it.success }) { it.sets + it.parts + it.minifigs }
}
