package ch.brickinventoryapp.datacollection.parts

import ch.brickinventoryapp.contract.AddPartResponse
import ch.brickinventoryapp.contract.GenericResponse
import ch.brickinventoryapp.contract.HoldingPart
import ch.brickinventoryapp.contract.HoldingRequest
import ch.brickinventoryapp.contract.PartColorRequest
import ch.brickinventoryapp.contract.PartsResponse
import ch.brickinventoryapp.contract.StorageDefaultRequest
import ch.brickinventoryapp.contract.StorageNameRequest
import ch.brickinventoryapp.contract.StorageRequest
import ch.brickinventoryapp.contract.mapping.asView
import ch.brickinventoryapp.data.repository.ListChanges
import ch.brickinventoryapp.data.repository.WholeList
import ch.brickinventoryapp.data.repository.allPages
import ch.brickinventoryapp.data.repository.asFeature
import ch.brickinventoryapp.data.repository.asRequest
import ch.brickinventoryapp.data.repository.caughtUp
import ch.brickinventoryapp.data.repository.directWithPrecondition
import ch.brickinventoryapp.data.repository.done
import ch.brickinventoryapp.data.repository.ifMatch
import ch.brickinventoryapp.data.repository.mapData
import ch.brickinventoryapp.data.repository.partConflict
import ch.brickinventoryapp.data.repository.promised
import ch.brickinventoryapp.data.repository.refreshByChanges
import ch.brickinventoryapp.data.repository.refreshPaged
import ch.brickinventoryapp.data.repository.refreshTagged
import ch.brickinventoryapp.data.repository.write
import ch.brickinventoryapp.dataapi.parts.PartsRepository
import ch.brickinventoryapp.dataremote.api.PartsApi
import ch.brickinventoryapp.dataremote.api.asRequest
import ch.brickinventoryapp.dataremote.client.safeCall
import ch.brickinventoryapp.dataremote.device.NetworkState.RetryPolicy
import ch.brickinventoryapp.model.data.SparePartChoice
import ch.brickinventoryapp.model.domain.AccountSelection
import ch.brickinventoryapp.model.domain.CategoryChoice
import ch.brickinventoryapp.model.domain.CategoryView
import ch.brickinventoryapp.model.domain.ColorPicker
import ch.brickinventoryapp.model.domain.ColorView
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.FilterColorView
import ch.brickinventoryapp.model.domain.LocationEntryView
import ch.brickinventoryapp.model.domain.LocationView
import ch.brickinventoryapp.model.domain.ManualPartView
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.NO_COLOR
import ch.brickinventoryapp.model.domain.PartEntry
import ch.brickinventoryapp.model.domain.PartInventory
import ch.brickinventoryapp.model.domain.PartView
import ch.brickinventoryapp.model.domain.PartialKey
import ch.brickinventoryapp.model.domain.PartsMetricsView
import ch.brickinventoryapp.model.domain.QuantityChange
import ch.brickinventoryapp.model.domain.Recorded
import ch.brickinventoryapp.model.domain.StockLocationView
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
 * Parts, minifigures and colors — via Retrofit; the common fetch logic stands in Fetch.kt.
 */
@Singleton
internal class PartsRepositoryImpl @Inject constructor(
    private val api: PartsApi,
    private val store: OfflineStore,
    private val retry: RetryPolicy,
    private val json: Json,
) : PartsRepository {

    /** The local lists by the display's filters; they also change through things edited offline. */
    override fun observeParts(
        search: String?,
        color: ColorPicker,
        category: CategoryChoice,
        spareParts: SparePartChoice
    ): Flow<Local<PartView>> =
        store.observe(
            Slots.PARTS,
            FilterColumns(
                searchText = search?.ifBlank { null },
                color = color.value,
                category = category.value,
                sparePart = spareParts.asFeature()
            )
        )

    override fun observeManualParts(search: String?): Flow<Local<ManualPartView>> =
        store.observe(Slots.MANUAL_PARTS, FilterColumns(searchText = search?.ifBlank { null }))

    /** With a held cursor one call for what changed; the pages of 500 only the first time or after a reset. */
    override suspend fun refreshParts(): Outcome<Unit> {
        val parts = store.refreshByChanges(Slots.PARTS, retry, ::partsChangedSince, ::wholePartsList)
        if (parts is Outcome.Failure) return parts
        return refreshManualParts()
    }

    private suspend fun partsChangedSince(since: String): Outcome<ListChanges<PartView>> =
        safeCall { api.getPartsChanges(since) }.mapData { r ->
            ListChanges(r.reset, r.cursor, r.parts.map { it.asView() }, r.removed.map { Slots.partKey(it.blPartNumber, it.colorId) })
        }

    private suspend fun wholePartsList(): Outcome<WholeList<PartView>> {
        var cursor: String? = null
        val all = allPages({ r: PartsResponse -> r.parts.map { it.asView() } }, Slots.PARTS.key, { it.total }, retry) { page ->
            safeCall { api.getParts(null, null, null, page, pageSize = 500, excludeManual = "1", changes = "1") }
                .also { r -> if (page == 1 && r is Outcome.Success) cursor = r.data.changesCursor }
        }
        return all.mapData { WholeList(it, cursor) }
    }

    /** A list without pages: the total is the length of the response. */
    override suspend fun refreshManualParts(): Outcome<Unit> = refreshManualParts(retry)

    /** After a write, one attempt: the person waits for it, and on failure the tab fetches the list when it is shown. */
    private suspend fun reloadManualParts(): Outcome<Unit> = refreshManualParts(retry.atMost(1))

    private suspend fun refreshManualParts(retry: RetryPolicy): Outcome<Unit> =
        store.refreshTagged(Slots.MANUAL_PARTS, { r -> r.parts.map { it.asView() } }, { it.parts.size }, retry) { _, tag ->
            api.getManualParts(null, null, null, tag = tag)
        }

    override suspend fun getPartsStats(accounts: AccountSelection?): Outcome<PartsMetricsView?> =
        safeCall { api.getPartsStats(accounts?.request) }.mapData { it.stats?.asView() }

    /**
     * The two filter lists of the parts tab — color and category. Without
     * cache: both carry counts that change with every added part;
     * a cache would show numbers that do not match the list.
     */
    override suspend fun getPartsFilterColors(accounts: AccountSelection?): Outcome<List<FilterColorView>> =
        safeCall { api.getPartsFilterColors(accounts?.request) }.promised({ it.success }, { null }) { r -> r.colors.map { it.asView() } }

    override suspend fun getPartsCategories(accounts: AccountSelection?): Outcome<List<CategoryView>> =
        safeCall { api.getPartsCategories(accounts?.request) }.promised({ it.success }, { null }) { r -> r.categories.map { it.asView() } }

    /**
     * „Can I build this?“ — which parts of a list are already there. Without cache like getSetsWithPart():
     * the response depends on a freely assembled list; one entry per list would be a store nobody invalidates
     * when a part is added.
     */
    override suspend fun getOwnedParts(
        parts: List<PartialKey>,
        accounts: AccountSelection?
    ): Outcome<Map<PartialKey, PartInventory>> =
        safeCall { api.getOwnedParts(HoldingRequest(parts = parts.map { HoldingPart(it.number, it.color) }), accounts?.request) }
            .promised({ it.success }) { r ->
                parts.mapNotNull { t -> r.holding["${t.number}|${t.color}"]?.let { t to PartInventory(it.total, it.loose) } }.toMap()
            }

    /** Set a part's storage location; an empty text deletes it. */
    override suspend fun setPartStorage(partNumber: String, colorId: Int, location: String): Outcome<String?> = store.serialized {
        store.caughtUp({ r -> FollowUp.PartLocation(partNumber, colorId, r.storage).takeIf { r.success } }, ::reloadManualParts) {
            safeCall { api.setPartStorage(partNumber, colorId, StorageRequest(storage = location)) }
        }
    }.promised({ it.success }) { it.storage }

    /**
     * Which storage locations are occupied. Without cache: the list is small and
     * changes with every entry — a cache would let the location just created be missing
     * from the suggestion.
     */
    override suspend fun getLocations(accounts: AccountSelection?): Outcome<List<LocationView>> =
        safeCall { api.getLocations(accounts?.request) }.promised({ it.success }) { r -> r.locations.map { it.asView() } }

    // ── The supply of storage locations ──
    //
    // Separate from getLocations(): there the occupied locations (for the filter), here the selectable ones
    // (for select field and settings); a freshly created location stands only here. Without cache, because
    // the list changes exactly when someone enters something here.

    override fun observeLocationStock(): Flow<Local<StockLocationView>> =
        store.observe(Slots.STORAGE_LOCATIONS)

    /** The default comes next to the list; in the store the location itself carries it. */
    override suspend fun refreshLocationStock(): Outcome<Unit> =
        store.refreshPaged(
            Slots.STORAGE_LOCATIONS,
            { r -> r.locations.map { StockLocationView(location = it.asView(), default = it.id == r.preset?.id) } },
            { it.locations.size },
            retry
        ) { _ -> safeCall { api.getLocationStock(null) } }

    override suspend fun getLocationStock(owner: List<Int>): Outcome<List<LocationEntryView>> =
        safeCall { api.getLocationStock(owner.takeIf { it.isNotEmpty() }?.joinToString(",")) }
            .promised({ it.success }) { r -> r.locations.map { it.asView() } }

    override suspend fun createLocation(name: String): Outcome<Unit> =
        store.caughtUp({ r -> r.location?.takeIf { r.success }?.let { FollowUp.LocationCreated(it.asView()) } }) {
            safeCall { api.createLocation(StorageNameRequest(name = name)) }
        }.promised({ it.success }) { }

    override suspend fun renameLocation(id: Int, old: String, name: String): Outcome<Unit> = store.serialized {
        store.caughtUp({ r -> r.location?.takeIf { r.success }?.let { FollowUp.LocationRenamed(old, it.asView()) } }, ::reloadManualParts) {
            safeCall { api.renameLocation(id, StorageNameRequest(name = name)) }
        }
    }.promised({ it.success }) { }

    override suspend fun deleteLocation(id: Int): Outcome<Unit> =
        store.caughtUp({ r -> FollowUp.LocationDeleted(id).takeIf { r.success } }) { safeCall { api.deleteLocation(id) } }
            .promised({ it.success }) { }

    /** The preselected storage location (star) — `null` switches the default off; what the server reports applies. */
    override suspend fun setLocationDefault(id: Int?): Outcome<Unit> =
        store.caughtUp({ r -> FollowUp.LocationDefault(r.preset?.id).takeIf { r.success } }) {
            safeCall { api.setLocationDefault(StorageDefaultRequest(id = id)) }
        }.promised({ it.success }) { }

    // ── In which sets is this part / this figure? ──
    //
    // For the detail dialog. Without cache: the response depends on exactly one
    // part and is fetched at the push of a button — one entry per part-color pair would never
    // become invalid when a set is added or disappears.
    override suspend fun getSetsWithPart(
        partNumber: String,
        colorId: Int,
        accounts: AccountSelection?
    ): Outcome<UsageView> =
        safeCall { api.getSetsWithPart(partNumber, colorId, accounts?.request) }.promised({ it.success }) { it.asView() }

    override suspend fun getBrickColors(): Outcome<List<ColorView>> =
        safeCall { api.getBrickColors() }.promised({ it.success }, { null }) { r -> r.colors.map { it.asView() } }

    /** Without a color NO_COLOR, never 0 (black); name and code then do not belong to it. */
    override suspend fun addPart(
        partNumber: String,
        colorId: Int,
        colorName: String?,
        colorHex: String?,
        quantity: Int,
        unitPrice: Money?,
        condition: Condition?,
        ownerUserId: Int?,
        storage: String?
    ): Outcome<Recorded> {
        val without = colorId == NO_COLOR
        val entry = PartEntry(
            number = partNumber, colorId = colorId, colorName = colorName.takeUnless { without },
            colorHex = colorHex.takeUnless { without }, quantity = quantity, unitPrice = unitPrice, condition = condition,
            owner = ownerUserId,
            storageLocation = storage
        )
        val request = entry.asRequest()
        return store.write(
            Editing.RecordPart(entry),
            { AddPartResponse(success = true, action = "gepuffert", partNumber = partNumber) },
            ::reloadManualParts
        ) { key ->
            safeCall { api.addPart(request, key) }
        }.promised({ it.success }) { Recorded(it.action == "added", it.partNumber, it.priceFromCondition) }
    }

    /**
     * The quantity also travels as a step from what the local list shows (quantityDelta).
     * @param owner owner of the card; null = own account.
     */
    override suspend fun updatePart(
        partNumber: String,
        colorId: Int,
        quantity: Int,
        owner: Int?
    ): Outcome<Unit> = store.serialized {
        // The base row and its version are read in the same turn as the write, so a second edit builds on the first.
        val row = manualRow(partNumber, colorId, owner)
        val change = QuantityChange(quantity = quantity, step = row?.quantity?.let { quantity - it })
        val editing = Editing.EditPart(partNumber, colorId, change, owner, row?.version)
        val r = store.write(editing, { GenericResponse(success = true) }, ::reloadManualParts) { key ->
            store.directWithPrecondition(json, editing, Json::partConflict, ::reloadManualParts) {
                api.updatePart(partNumber, colorId, change.asRequest(), owner, key, ifMatch(editing.base))
            }
        }
        if (r is Outcome.Success && !r.buffered) adoptVersion(editing, r.data.version)
        r.done()
    }

    /** Offline too: the part disappears from the list immediately, the server learns of it later. */
    override suspend fun deletePart(partNumber: String, colorId: Int, owner: Int?): Outcome<Unit> = store.serialized {
        val editing = Editing.DeletePart(partNumber, colorId, owner, manualRow(partNumber, colorId, owner)?.version)
        store.write(editing, { GenericResponse(success = true) }, ::reloadManualParts) { key ->
            store.directWithPrecondition(json, editing, Json::partConflict, ::reloadManualParts) {
                api.deletePart(partNumber, colorId, owner, key, ifMatch(editing.base))
            }
        }.done()
    }

    /**
     * The version the server names after a direct edit: the next edit builds on it, not on the one it replaced. A row
     * that no longer carries that one came from the server meanwhile and names its own.
     */
    private suspend fun adoptVersion(e: Editing.EditPart, version: String) {
        val v = version.ifBlank { null } ?: return
        val area = store.area() ?: return
        store.changeOne(Slots.MANUAL_PARTS, area, Slots.manualPartPrefix(e.partNumber, e.colorId), e::matches) { row ->
            row.copy(version = v).takeIf { row.version == e.base }
        }
    }

    /** The row the user edited, as the local list shows it: its quantity is the step's base, its version the precondition's. */
    private suspend fun manualRow(partNumber: String, colorId: Int, owner: Int?) =
        store.readOne(Slots.MANUAL_PARTS, Slots.manualPartPrefix(partNumber, colorId)) { owner == null || it.userId == owner }

    /**
     * Change a manual part's colour; [colorId] is the old colour that names the row, [owner] null is the own account.
     */
    override suspend fun setPartColor(
        partNumber: String,
        colorId: Int,
        newColor: Int,
        colorName: String?,
        colorHex: String?,
        owner: Int?
    ): Outcome<Unit> {
        val name = colorName.takeUnless { newColor == NO_COLOR }
        val hex = colorHex.takeUnless { newColor == NO_COLOR }
        val effect = FollowUp.PartColor(partNumber, colorId, newColor, name, hex, owner)
        return store.serialized {
            store.caughtUp({ r -> effect.takeIf { r.success } }, ::reloadManualParts) {
                safeCall {
                    api.setPartColor(partNumber, colorId, PartColorRequest(colorId = newColor, colorName = name, colorHex = hex), owner)
                }
            }
        }.promised({ it.success }) { }
    }
}
