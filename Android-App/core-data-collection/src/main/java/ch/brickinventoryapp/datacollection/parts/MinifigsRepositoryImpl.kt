package ch.brickinventoryapp.datacollection.parts

import ch.brickinventoryapp.contract.AddMinifigResponse
import ch.brickinventoryapp.contract.GenericResponse
import ch.brickinventoryapp.contract.StorageRequest
import ch.brickinventoryapp.contract.mapping.asView
import ch.brickinventoryapp.data.repository.ListChanges
import ch.brickinventoryapp.data.repository.WholeList
import ch.brickinventoryapp.data.repository.asRequest
import ch.brickinventoryapp.data.repository.caughtUp
import ch.brickinventoryapp.data.repository.directWithPrecondition
import ch.brickinventoryapp.data.repository.done
import ch.brickinventoryapp.data.repository.figureConflict
import ch.brickinventoryapp.data.repository.ifMatch
import ch.brickinventoryapp.data.repository.mapData
import ch.brickinventoryapp.data.repository.promised
import ch.brickinventoryapp.data.repository.refreshByChanges
import ch.brickinventoryapp.data.repository.refreshTagged
import ch.brickinventoryapp.data.repository.write
import ch.brickinventoryapp.dataapi.parts.MinifigsRepository
import ch.brickinventoryapp.dataremote.api.MinifigsApi
import ch.brickinventoryapp.dataremote.api.asRequest
import ch.brickinventoryapp.dataremote.client.safeCall
import ch.brickinventoryapp.dataremote.device.NetworkState.RetryPolicy
import ch.brickinventoryapp.model.domain.AccountSelection
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.FigureEntry
import ch.brickinventoryapp.model.domain.FigureView
import ch.brickinventoryapp.model.domain.ManualMinifigView
import ch.brickinventoryapp.model.domain.MinifigsMetricsView
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.QuantityChange
import ch.brickinventoryapp.model.domain.Recorded
import ch.brickinventoryapp.model.domain.UsageView
import ch.brickinventoryapp.model.local.Local
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.offline.Editing
import ch.brickinventoryapp.offline.FilterColumns
import ch.brickinventoryapp.offline.OfflineStore
import ch.brickinventoryapp.offline.OfflineStore.FollowUp
import ch.brickinventoryapp.offline.Slots
import ch.brickinventoryapp.offline.changeOne
import ch.brickinventoryapp.offline.readOne
import ch.brickinventoryapp.offline.serialized
import kotlinx.coroutines.flow.Flow
import kotlinx.serialization.json.Json
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Minifigures from sets and manually added ones — via Retrofit; the common fetch logic stands in Fetch.kt.
 */
@Singleton
internal class MinifigsRepositoryImpl @Inject constructor(
    private val api: MinifigsApi,
    private val store: OfflineStore,
    private val retry: RetryPolicy,
    private val json: Json,
) : MinifigsRepository {

    /** The local lists by search text, like PartsRepository.observeParts. */
    override fun observeMinifigs(search: String?): Flow<Local<FigureView>> =
        store.observe(Slots.FIGURES, FilterColumns(searchText = search?.ifBlank { null }))

    override fun observeManualMinifigs(search: String?): Flow<Local<ManualMinifigView>> =
        store.observe(Slots.MANUAL_FIGURES, FilterColumns(searchText = search?.ifBlank { null }))

    /** The figures from sets with a held cursor in one call for what changed; whole only the first time or after a reset. */
    override suspend fun refreshMinifigs(): Outcome<Unit> {
        val figures = store.refreshByChanges(Slots.FIGURES, retry, ::figuresChangedSince, ::wholeFigureList)
        if (figures is Outcome.Failure) return figures
        return refreshManualFigures()
    }

    private suspend fun figuresChangedSince(since: String): Outcome<ListChanges<FigureView>> =
        safeCall { api.getMinifigsChanges(since, source = FROM_SETS) }.mapData { r ->
            ListChanges(r.reset, r.cursor, r.figs.map { it.asView() }, r.removed.map { Slots.figureKey(it.figKey) })
        }

    /** Without pages: the server answers the figures from sets in one response. */
    private suspend fun wholeFigureList(): Outcome<WholeList<FigureView>> =
        retry.retry { safeCall { api.getMinifigs(source = FROM_SETS, changes = "1") } }
            .mapData { r -> WholeList(r.figs.map { it.asView() }, r.changesCursor) }

    private suspend fun refreshManualFigures(retry: RetryPolicy = this.retry): Outcome<Unit> =
        store.refreshTagged(Slots.MANUAL_FIGURES, { r -> r.figs.map { it.asView() } }, { it.figs.size }, retry) { _, tag ->
            api.getManualMinifigs(null, null, tag = tag)
        }

    /** After a write, one attempt: the person waits for it, and on failure the tab fetches the list when it is shown. */
    private suspend fun reloadManualFigures(): Outcome<Unit> = refreshManualFigures(retry.atMost(1))

    /** The same for a minifigure — it has no color (migration 0024). */
    override suspend fun setFigStorage(figNumber: String, location: String): Outcome<String?> = store.serialized {
        store.caughtUp({ r -> FollowUp.MinifigLocation(figNumber, r.storage).takeIf { r.success } }, ::reloadManualFigures) {
            safeCall { api.setFigStorage(figNumber, StorageRequest(storage = location)) }
        }
    }.promised({ it.success }) { it.storage }

    override suspend fun addMinifig(
        figNumber: String,
        blFigNumber: String?,
        quantity: Int,
        unitPrice: Money?,
        condition: Condition?,
        ownerUserId: Int?,
        storage: String?
    ): Outcome<Recorded> =
        FigureEntry(
            number = figNumber,
            blNumber = blFigNumber,
            quantity = quantity,
            unitPrice = unitPrice,
            condition = condition,
            owner = ownerUserId,
            storageLocation = storage
        ).let { entry ->
            val request = entry.asRequest()
            store.write(
                Editing.RecordFigure(entry),
                { AddMinifigResponse(success = true, action = "gepuffert", figNumber = figNumber) },
                ::reloadManualFigures
            ) { key ->
                safeCall { api.addMinifig(request, key) }
            }.promised({ it.success }) { Recorded(it.action == "added", it.figNumber, it.priceFromCondition) }
        }

    /**
     * Like PartsRepository.updatePart: the quantity also as a step.
     *
     * @param owner owner of the card; null = own account.
     */
    override suspend fun updateMinifig(
        figNumber: String,
        quantity: Int,
        owner: Int?
    ): Outcome<Unit> = store.serialized {
        // The base row and its version are read in the same turn as the write, so a second edit builds on the first.
        val row = manualRow(figNumber, owner)
        val change = QuantityChange(quantity = quantity, step = row?.quantity?.let { quantity - it })
        val editing = Editing.EditFigure(figNumber, change, owner, row?.version)
        val r = store.write(editing, { GenericResponse(success = true) }, ::reloadManualFigures) { key ->
            store.directWithPrecondition(json, editing, Json::figureConflict, ::reloadManualFigures) {
                api.updateMinifig(figNumber, change.asRequest(), owner, key, ifMatch(editing.base))
            }
        }
        if (r is Outcome.Success && !r.buffered) adoptVersion(editing, r.data.version)
        r.done()
    }

    /** Offline too, like PartsRepository.deletePart. */
    override suspend fun deleteMinifig(figNumber: String, owner: Int?): Outcome<Unit> = store.serialized {
        val editing = Editing.DeleteFigure(figNumber, owner, manualRow(figNumber, owner)?.version)
        store.write(editing, { GenericResponse(success = true) }, ::reloadManualFigures) { key ->
            store.directWithPrecondition(json, editing, Json::figureConflict, ::reloadManualFigures) {
                api.deleteMinifig(figNumber, owner, key, ifMatch(editing.base))
            }
        }.done()
    }

    /** Like PartsRepositoryImpl.adoptVersion: the next edit builds on the version after this one. */
    private suspend fun adoptVersion(e: Editing.EditFigure, version: String) {
        val v = version.ifBlank { null } ?: return
        val area = store.area() ?: return
        store.changeOne(Slots.MANUAL_FIGURES, area, Slots.manualFigurePrefix(e.figNumber), e::matches) { row ->
            row.copy(version = v).takeIf { row.version == e.base }
        }
    }

    /** The row the user edited, as the local list shows it (step base and precondition). */
    private suspend fun manualRow(figNumber: String, owner: Int?) =
        store.readOne(Slots.MANUAL_FIGURES, Slots.manualFigurePrefix(figNumber)) { owner == null || it.userId == owner }

    override suspend fun getMinifigStats(accounts: AccountSelection?): Outcome<MinifigsMetricsView> =
        safeCall { api.getMinifigStats(accounts?.request) }.mapData { it.stats.asView() }

    override suspend fun getSetsWithMinifig(
        figNumber: String,
        accounts: AccountSelection?
    ): Outcome<UsageView> =
        safeCall { api.getSetsWithMinifig(figNumber, accounts?.request) }.promised({ it.success }) { it.asView() }

    private companion object {
        /** The offline figure list holds the figures from sets; the manual ones are a list of their own. */
        const val FROM_SETS = "set"
    }
}
