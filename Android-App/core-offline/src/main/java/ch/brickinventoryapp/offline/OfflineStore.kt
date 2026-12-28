package ch.brickinventoryapp.offline

import ch.brickinventoryapp.model.domain.CatalogMetaView
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.EntryRequest
import ch.brickinventoryapp.model.domain.FigureView
import ch.brickinventoryapp.model.domain.FiguresValuationView
import ch.brickinventoryapp.model.domain.HouseholdStatusView
import ch.brickinventoryapp.model.domain.LocationEntryView
import ch.brickinventoryapp.model.domain.ManualMinifigView
import ch.brickinventoryapp.model.domain.ManualPartView
import ch.brickinventoryapp.model.domain.MemberView
import ch.brickinventoryapp.model.domain.MetricsView
import ch.brickinventoryapp.model.domain.PartView
import ch.brickinventoryapp.model.domain.PartsValuationView
import ch.brickinventoryapp.model.domain.PeriodOverview
import ch.brickinventoryapp.model.domain.PriceAlertView
import ch.brickinventoryapp.model.domain.ProfitView
import ch.brickinventoryapp.model.domain.SetTotals
import ch.brickinventoryapp.model.domain.SetView
import ch.brickinventoryapp.model.domain.StockLocationView
import ch.brickinventoryapp.model.domain.ValuationView
import ch.brickinventoryapp.model.domain.VoucherView
import ch.brickinventoryapp.model.domain.WantedItemView
import ch.brickinventoryapp.model.local.Local
import ch.brickinventoryapp.model.local.StockKind
import ch.brickinventoryapp.model.time.Clock
import ch.brickinventoryapp.model.util.catchUnlessCancelled
import ch.brickinventoryapp.model.words.GermanPartNames
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.merge
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import java.util.UUID
import kotlin.coroutines.AbstractCoroutineContextElement
import kotlin.coroutines.CoroutineContext

/**
 * A local list with type, key, its [StoreShape], the columns by which
 * it is filtered, and how an [OfflineStore.Effect] changes it — typed per
 * compartment, so that the store does not have to convert anything.
 */
public class Domain<T : Any> internal constructor(
    public val kind: StockKind,
    internal val form: StoreShape<T, *>,
    public val key: (T) -> String,
    public val apply: (List<T>, OfflineStore.Effect) -> List<T> = { l, _ -> l },
    /** The key prefix of the rows an effect can touch, so only they are read; null: it may touch the whole list. */
    internal val reach: (OfflineStore.Effect) -> String? = { null },
    /** Whether the server's row is newer than the version the edit was made on: its step may already be in it. */
    internal val booked: (T, Editing) -> Boolean = { _, _ -> false },
    /** The search in the words the rows are stored in, if the UI shows others; null if it is the same. */
    private val searchAlso: (String) -> String? = { null },
    public val columns: (T) -> FilterColumns = { FilterColumns() },
) {
    /**
     * [waiting] over a list from the server. A step is left out where it may already be in the row: applied again the
     * quantity would count it twice, while accepting or refusing the edit fetches the row anyway.
     */
    internal fun overlay(list: List<T>, waiting: Editing): List<T> {
        val asDelivered = list.filter { booked(it, waiting) }.associateBy(key)
        val changed = apply(list, waiting)
        return if (asDelivered.isEmpty()) changed else changed.map { asDelivered[key(it)] ?: it }
    }

    internal fun asked(filter: FilterColumns): FilterColumns = filter.copy(searchAlso = filter.searchText?.let(searchAlso))
}

public object Slots {
    public val SETS: Domain<SetView> = Domain(
        StockKind.SETS,
        StoreShape(SetRow.serializer(), StoreRows::set, StoreRows::set),
        { it.setNumber },
        LocalApplication::sets,
        EditReach::set,
    ) {
        // Like the server: number, name, theme and year (without year „0“).
        FilterColumns(
            searchText(it.setNumber, it.name, it.theme.orEmpty(), (it.year ?: 0).toString()),
            theme = it.theme,
            storageLocation = it.storage
        )
    }
    public val WANTED_LIST: Domain<WantedItemView> =
        Domain(
            StockKind.WANTED_LIST,
            StoreShape(WantedRow.serializer(), StoreRows::wanted, StoreRows::wanted),
            { NonStockApplication.wantedKey(it) },
            NonStockApplication::wantedList,
            EditReach::wanted,
        ) {
            FilterColumns(searchText(it.setNumber, it.name), condition = it.condition.identifier)
        }

    /** Keyed like the server's groups (BrickLink number and color), so a removed group names its row. */
    public val PARTS: Domain<PartView> = Domain(
        StockKind.PARTS,
        StoreShape(PartRow.serializer(), StoreRows::part, StoreRows::part),
        { partKey(it.blPartNumber ?: it.partNumber, it.colorId) },
        columns = {
            FilterColumns(
                searchText(it.partNumber, it.partName, it.blPartNumber),
                color = it.colorName,
                category = it.categoryName,
                sparePart = it.isSpare
            )
        },
        searchAlso = GermanPartNames::searchedInEnglish,
    )

    /** Keyed like the server's groups (the number trimmed, in lower case), so a removed group names its row. */
    public val FIGURES: Domain<FigureView> =
        Domain(
            StockKind.FIGURES,
            StoreShape(MinifigRow.serializer(), StoreRows::figure, StoreRows::figure),
            { figureKey(it.figNumber) },
            columns = {
                FilterColumns(searchText(it.figNumber, it.figName))
            }
        )
    public val MANUAL_PARTS: Domain<ManualPartView> = Domain(
        StockKind.MANUAL_PARTS,
        StoreShape(ManualPartRow.serializer(), ManualRows::manualPart, ManualRows::manualPart),
        { "${manualPartPrefix(it.partNumber, it.colorId)}${it.userId}" },
        LocalApplication::manualParts,
        EditReach::part,
        { p, w -> w is Editing.EditPart && w.change.step != null && w.base != null && w.matches(p) && p.version != w.base },
        GermanPartNames::searchedInEnglish,
    ) {
        FilterColumns(searchText(it.partNumber, it.partName, it.blPartNumber), storageLocation = it.storage)
    }
    public val MANUAL_FIGURES: Domain<ManualMinifigView> = Domain(
        StockKind.MANUAL_FIGURES,
        StoreShape(ManualMinifigRow.serializer(), ManualRows::manualMinifig, ManualRows::manualMinifig),
        { "${manualFigurePrefix(it.figNumber)}${it.userId}" },
        LocalApplication::manualMinifigs,
        EditReach::figure,
        { m, w -> w is Editing.EditFigure && w.change.step != null && w.base != null && w.matches(m) && m.version != w.base },
    ) {
        FilterColumns(searchText(it.figNumber, it.figName))
    }
    public val VOUCHERS: Domain<VoucherView> =
        Domain(
            StockKind.VOUCHERS,
            StoreShape(VoucherRow.serializer(), NonStockRows::voucher, NonStockRows::voucher),
            { it.id.toString() }
        )

    /** At most one alert per set and condition, as at the server. */
    public val PRICE_ALARMS: Domain<PriceAlertView> =
        Domain(
            StockKind.PRICE_ALARMS,
            StoreShape(AlarmRow.serializer(), NonStockRows::alarm, NonStockRows::alarm),
            { "${it.setNumber}|${it.condition.identifier}" },
            NonStockApplication::priceAlarms,
            EditReach::alarm,
        ) {
            FilterColumns(searchText(it.setNumber, it.name), condition = it.condition.identifier)
        }

    /** The own supply of storage locations including the default. */
    public val STORAGE_LOCATIONS: Domain<StockLocationView> =
        Domain(
            StockKind.STORAGE_LOCATIONS,
            StoreShape(StockRow.serializer(), NonStockRows::stock, NonStockRows::stock),
            { it.location.id.toString() },
            NonStockApplication::storageLocations
        ) {
            FilterColumns(searchText(it.location.name))
        }

    /**
     * Single responses without a list: one row per area. Like the lists they lie in
     * Room, so that sign-out, area and encryption are the same for everything.
     */
    public val METRICS: Domain<MetricsView> = Domain(
        StockKind.METRICS,
        StoreShape(MetricsRow.serializer(), NonStockRows::metrics, NonStockRows::metrics),
        { SINGLE }
    )
    public val CATALOG_META: Domain<CatalogMetaView> = Domain(
        StockKind.CATALOG_META,
        StoreShape(CatalogMetaRow.serializer(), NonStockRows::catalogMeta, NonStockRows::catalogMeta),
        { SINGLE }
    )

    /**
     * The finance tab's read models, one row per area each: the screen shows what was last
     * fetched at once and the refresh replaces it. Only for one's own scope; selected
     * accounts are asked of the server alone.
     */
    public val VALUATION: Domain<ValuationView> = Domain(
        StockKind.VALUATION,
        StoreShape(ValuationRow.serializer(), FinanceRows::valuation, FinanceRows::valuation),
        { SINGLE }
    )
    public val PARTS_VALUATION: Domain<PartsValuationView> = Domain(
        StockKind.PARTS_VALUATION,
        StoreShape(PartsValuationRow.serializer(), FinanceRows::partsValuation, FinanceRows::partsValuation),
        { SINGLE }
    )
    public val FIGURES_VALUATION: Domain<FiguresValuationView> = Domain(
        StockKind.FIGURES_VALUATION,
        StoreShape(FiguresValuationRow.serializer(), FinanceRows::figuresValuation, FinanceRows::figuresValuation),
        { SINGLE }
    )
    public val PROFIT: Domain<ProfitView> =
        Domain(StockKind.PROFIT, StoreShape(ProfitRow.serializer(), FinanceRows::profit, FinanceRows::profit), { SINGLE })

    /** One row per period: switching back to „week“ shows the stored week at once. Version 2: the
     * whole overview instead of the chart alone (OverviewRows.kt). */
    public val OVERVIEW: Domain<PeriodOverview> = Domain(
        StockKind.VALUE_HISTORY,
        StoreShape(OverviewRow.serializer(), OverviewRows::overview, OverviewRows::overview, version = 2),
        { it.period }
    )

    /** The household status (one row per area) and its members for the account filter, both only read offline. */
    public val HOUSEHOLD: Domain<HouseholdStatusView> = Domain(
        StockKind.HOUSEHOLD,
        StoreShape(HouseholdRow.serializer(), HouseholdRows::household, HouseholdRows::household),
        { SINGLE }
    )
    public val HOUSEHOLD_MEMBERS: Domain<MemberView> = Domain(
        StockKind.HOUSEHOLD_MEMBERS,
        StoreShape(MemberRow.serializer(), HouseholdRows::member, HouseholdRows::member),
        { it.id.toString() }
    )

    private const val SINGLE = "einzeln"

    /** The key of [PARTS] for a group the server names by BrickLink number and color. */
    public fun partKey(blPartNumber: String, colorId: Int): String = "$blPartNumber|$colorId"

    /** The key of [FIGURES] for a group the server names by its number. */
    public fun figureKey(figNumber: String): String = figNumber.trim().lowercase()

    /** What the keys of [MANUAL_PARTS] for one part and color begin with; the owner follows. */
    public fun manualPartPrefix(partNumber: String, colorId: Int): String = "$partNumber|$colorId|"

    /** What the keys of [MANUAL_FIGURES] for one figure begin with; the owner follows. */
    public fun manualFigurePrefix(figNumber: String): String = "$figNumber|"

    private fun searchText(vararg fields: String?) = fields.filterNotNull().joinToString("\n").lowercase()
}

/**
 * Schedules sending the outbox; on the device via WorkManager (OutboxWorker). [userChange]: the person just
 * changed something and waits for it to reach the server, so the run may go ahead of other background work.
 */
public fun interface OutboxPlanner {
    public suspend fun scheduleWork(userChange: Boolean)
}

/**
 * The local truth of the UI: lists and outbox per area (server and account). The server stays authoritative — what it
 * delivers replaces the list; edits not yet sent are laid over it again afterwards, so that they do not briefly
 * disappear until the outbox is empty. It is built in core-data, which knows the area of the signed-in account.
 */
public class OfflineStore(
    private val stock: LocalInventory,
    /** A test passes a OutboxStorage in and looks there; the store does not show it. */
    private val outbox: Outbox,
    /** The area as it applies now: for writing and for the comparison before and after a fetch. */
    private val areaSource: suspend () -> String?,
    private val planner: OutboxPlanner = OutboxPlanner {},
    private val clock: () -> Long = Clock.System::now,
    private val keySource: () -> String = { UUID.randomUUID().toString() },
    /**
     * The same area as a flow, for observing. On the device a StateFlow of the
     * session; without it every new observation asks the source once.
     */
    areaFlow: Flow<String?> = flow { emit(areaSource()) },
    /** Where a report about discarded items goes; on the device the log. */
    private val log: (String) -> Unit = {},
    private val json: Json,
    /** Where lists are decoded and sorted; on the device the injected Default dispatcher. */
    private val background: CoroutineDispatcher,
) {
    /**
     * What a write changes in the local lists. Two kinds, so that the type
     * says what may go into the outbox: [Editing] waits without network and is
     * sent later; [FollowUp] exists only online and only updates the store.
     */
    public sealed interface Effect {
        /** The lists that change. */
        public val kinds: Set<StockKind>
    }

    /**
     * The result of a write that works only online, for the local list.
     * Without outbox: what the server calculates for it comes with the next sync.
     */
    public sealed interface FollowUp : Effect {
        public data class SetQuantitySet(val setNumber: String, val quantity: Int) : FollowUp {
            override val kinds: Set<StockKind> get() = setOf(StockKind.SETS)
        }

        public data class SetLocation(val setNumber: String, val location: String?) : FollowUp {
            override val kinds: Set<StockKind> get() = setOf(StockKind.SETS)
        }

        public data class SetRemoved(val setNumber: String) : FollowUp {
            override val kinds: Set<StockKind> get() = setOf(StockKind.SETS)
        }

        /** [all]: all purchases move, the old owner disappears from the tile. */
        public data class SetMoved(val setNumber: String, val from: Int?, val to: Int, val all: Boolean) : FollowUp {
            override val kinds: Set<StockKind> get() = setOf(StockKind.SETS)
        }

        /** A changed purchase: the server sends along the new summary of the set. */
        public data class SetSummary(val agg: SetTotals) : FollowUp {
            override val kinds: Set<StockKind> get() = setOf(StockKind.SETS)
        }

        public data class WantedItemMoved(val setNumber: String, val condition: Condition, val from: Int, val to: Int) : FollowUp {
            override val kinds: Set<StockKind> get() = setOf(StockKind.WANTED_LIST)
        }

        /** The wishlist item goes into the collection: out of the wishlist, into the gallery. */
        public data class WantedItemAdopted(
            val setNumber: String,
            val condition: Condition,
            val owner: Int?,
            val request: EntryRequest
        ) : FollowUp {
            override val kinds: Set<StockKind> get() = setOf(StockKind.WANTED_LIST, StockKind.SETS)
        }

        public data class PartLocation(val partNumber: String, val colorId: Int, val location: String?) : FollowUp {
            override val kinds: Set<StockKind> get() = setOf(StockKind.MANUAL_PARTS)
        }

        /** The color is part of the key: if it hits an existing row, the server merges both. */
        public data class PartColor(
            val partNumber: String,
            val colorId: Int,
            val newColor: Int,
            val colorName: String?,
            val colorHex: String?,
            val owner: Int?
        ) : FollowUp {
            override val kinds: Set<StockKind> get() = setOf(StockKind.MANUAL_PARTS)
        }

        public data class MinifigLocation(val figNumber: String, val location: String?) : FollowUp {
            override val kinds: Set<StockKind> get() = setOf(StockKind.MANUAL_FIGURES)
        }

        /** A renamed place has the new name everywhere it stood, also in the supply. */
        public data class LocationRenamed(val old: String, val newValue: LocationEntryView) : FollowUp {
            override val kinds: Set<StockKind> get() = setOf(
                StockKind.SETS,
                StockKind.MANUAL_PARTS,
                StockKind.MANUAL_FIGURES,
                StockKind.STORAGE_LOCATIONS
            )
        }

        public data class LocationCreated(val location: LocationEntryView) : FollowUp {
            override val kinds: Set<StockKind> get() = setOf(StockKind.STORAGE_LOCATIONS)
        }

        public data class LocationDeleted(val id: Int) : FollowUp {
            override val kinds: Set<StockKind> get() = setOf(StockKind.STORAGE_LOCATIONS)
        }

        /** null: no default any more. */
        public data class LocationDefault(val id: Int?) : FollowUp {
            override val kinds: Set<StockKind> get() = setOf(StockKind.STORAGE_LOCATIONS)
        }

        /** The server sends back the saved alert; it replaces that of the set in the same condition. */
        public data class AlarmSet(val alarm: PriceAlertView) : FollowUp {
            override val kinds: Set<StockKind> get() = setOf(StockKind.PRICE_ALARMS)
        }

        public data class AlarmRemoved(val setNumber: String, val condition: Condition) : FollowUp {
            override val kinds: Set<StockKind> get() = setOf(StockKind.PRICE_ALARMS)
        }
    }

    private val current: Flow<String?> = areaFlow.map { valid(it) }.distinctUntilChanged()

    /** Emits whenever an account becomes the current one: at the start and after a sign-in. */
    public val signIns: Flow<Unit> = current.filterNotNull().map { }

    internal val lists: AreaLists = AreaLists(stock, json, log, clock)

    /** What waits for the server; it changes the lists here under their locks. */
    public val queue: OutboxQueue = OutboxQueue(outbox, lists, ::area, current, planner, keySource)

    /** Edits whose online attempt runs; until its end they are kept beside the queue. */
    public val attempts: DirectAttempts = DirectAttempts(outbox, lists, queue, ::area)

    /** What the server did not take over, until the user decides. */
    public val held: HeldEdits = HeldEdits(outbox, queue, ::area, current)

    /** The server's page tags of the stored lists, for refreshing them conditionally. */
    public val tags: ListTags = ListTags(stock, lists)

    /** The valid area, scattered; null = not signed in, then nothing is stored. */
    public suspend fun area(): String? = valid(catchUnlessCancelled { areaSource() }.getOrNull())

    /**
     * The local list, only with the rows [filter] matches, in [order] (rows equal in it, and all without one, in the
     * store's order). Room asks the filtered query anew on every change, so what was changed offline also appears in
     * a filtered view. After a change only the changed rows are decoded and placed ([IncrementalList]), on
     * [background]: a list of thousands of rows would otherwise be read and sorted on the collector's thread.
     */
    @OptIn(ExperimentalCoroutinesApi::class)
    public fun <T : Any> observe(
        domain: Domain<T>,
        filter: FilterColumns = FilterColumns(),
        order: Comparator<in T>? = null,
    ): Flow<Local<T>> = current.flatMapLatest { areaId ->
        when {
            areaId == null -> flowOf(Local(emptyList(), null))
            filter == FilterColumns() -> stock.observe(areaId, domain.kind)
            else -> stock.observe(areaId, domain.kind, domain.asked(filter))
        }.decodedBy(lists.incremental(domain, order))
    }.flowOn(background)

    /** One row of [domain] by its key, without reading the whole list; null while there is none. */
    @OptIn(ExperimentalCoroutinesApi::class)
    public fun <T : Any> observeOne(domain: Domain<T>, key: String): Flow<T?> = current.flatMapLatest { areaId ->
        if (areaId == null) {
            flowOf(null)
        } else {
            stock.observeOne(areaId, domain.kind, key).map { it?.let { row -> lists.decodeOne(domain, row) } }
        }
    }.distinctUntilChanged().flowOn(background)

    /**
     * Every later change to one of the [slots] — for key figures the server calculates over these lists. It watches
     * the lists' revision marks, not the lists: decoding thousands of rows per write only to compare them cost more
     * than the refresh it triggers.
     */
    @OptIn(ExperimentalCoroutinesApi::class)
    public fun altered(vararg slots: Domain<*>): Flow<Unit> = current.flatMapLatest { areaId ->
        if (areaId == null) {
            emptyFlow()
        } else {
            merge(*slots.map { f -> stock.observeRevision(areaId, f.kind).distinctUntilChanged().drop(1) }.toTypedArray())
        }
    }.map { }

    /** The local list, only with the rows [filter] matches; null if nobody is signed in. */
    public suspend fun <T : Any> read(domain: Domain<T>, filter: FilterColumns = FilterColumns()): Local<T>? {
        val areaId = area() ?: return null
        val rows = when (filter) {
            FilterColumns() -> stock.read(areaId, domain.kind)
            else -> stock.filter(areaId, domain.kind, domain.asked(filter))
        }
        return lists.decode(domain, rows)
    }

    /**
     * Take over the server's whole list; whatever is still waiting lies over it again afterwards. [tags] are the
     * server's ETags of the pages it came in; without them (a list not fetched conditionally) the old ones go.
     * [changesCursor]: where the server's list of changes continues after this list ([adoptChanges]); it takes the
     * tags' place.
     */
    public suspend fun <T : Any> adopt(
        domain: Domain<T>,
        list: List<T>,
        area: String? = null,
        tags: List<String>? = null,
        changesCursor: String? = null,
    ) {
        val areaId = area ?: area() ?: return
        val marks = changesCursor?.let { listOf(ListTags.cursorTag(it)) } ?: tags
        lists.claim(areaId)
        // Under the lock: a buffer() between reading the outbox and
        // writing would otherwise get lost with the server list.
        lists.lock(areaId, domain.kind).withLock {
            val waiting = outbox.all(areaId).map { it.editing }.filter { it.kind == domain.kind }
            var together = list
            for (w in waiting) together = domain.overlay(together, w)
            lists.adoptions.count(areaId, domain.kind)
            // Tags first gone, then the rows, then the new tags: a death in between leaves no tag for rows it did not name.
            stock.rememberTags(areaId, domain.kind, null)
            stock.replace(areaId, domain.kind, lists.encode(domain, together), clock())
            if (marks != null) stock.rememberTags(areaId, domain.kind, marks)
        }
    }

    /**
     * Take over one row of a keyed compartment (one period of the history, one set); the other rows
     * stay. [replaces]: the key a local row had before the server normalized it („7820“ → „7820-1“).
     * Edits still waiting lie over the row, as in [adopt], so a queued change does not vanish.
     */
    public suspend fun <T : Any> adoptOne(domain: Domain<T>, item: T, area: String, replaces: String? = null) {
        lists.claim(area)
        lists.lock(area, domain.kind).withLock {
            val key = domain.key(item)
            var row = listOf(item)
            for (w in outbox.all(area).map { it.editing }.filter { it.kind == domain.kind }) row = domain.overlay(row, w)
            // One row written, the others neither read nor decoded: a set list of thousands stays untouched.
            val kept = lists.encode(domain, row.filter { domain.key(it) == key }).firstOrNull()
            stock.upsertOne(area, domain.kind, key, kept, replaces?.takeIf { it != key }, clock())
        }
    }

    /**
     * Take over what changed at the server since the list's cursor: [changed] rows replace theirs, the rows under
     * [removed] go, every other row is neither read nor written. One step with the cursor: a transaction and an
     * observer's reading per list instead of per row, and no death in between leaves a cursor for rows not written.
     */
    public suspend fun <T : Any> adoptChanges(domain: Domain<T>, changed: List<T>, removed: List<String>, cursor: String, area: String) {
        lists.claim(area)
        lists.lock(area, domain.kind).withLock {
            val waiting = outbox.all(area).map { it.editing }.filter { it.kind == domain.kind }
            val keys = changed.mapTo(LinkedHashSet(), domain.key)
            // An edit may add a row of its own (a new entry); only the rows the server named are written here.
            val rows = waiting.fold(changed) { rows, w -> domain.overlay(rows, w) }.filter { domain.key(it) in keys }
            val written = rows.mapTo(HashSet(), domain.key)
            stock.atomically {
                stock.applyRows(area, domain.kind, lists.encode(domain, rows), (removed - keys) + (keys - written), clock())
                stock.rememberTags(area, domain.kind, listOf(ListTags.cursorTag(cursor)))
            }
            if (removed.isNotEmpty() || changed.isNotEmpty()) lists.adoptions.count(area, domain.kind)
        }
    }

    /** Apply what succeeded online locally too, so that the list is right immediately. */
    public suspend fun applyChange(effect: Effect, area: String? = null) {
        val areaId = area ?: area() ?: return
        // One list after another, never two locks at once: this way nothing can deadlock.
        for (kind in effect.kinds) lists.lock(areaId, kind).withLock { lists.applyLocked(kind, effect, areaId) }
    }

    /** One write of this store at a time ([serialized]). */
    internal val writeLock: Mutex = Mutex()

    /** On sign-out: the lists of all areas. The unsent edits are no copy of the server; they go by [HeldEdits.giveUpAll]. */
    public suspend fun empty(): Unit = stock.empty()
}

private fun valid(areaId: String?) = areaId?.takeIf { it.isNotBlank() }

/** One decoder per collection: its cache lives as long as the observer, never shared between two. */
private fun <T : Any> Flow<Local<LocalRow>>.decodedBy(decoder: () -> IncrementalList<T>): Flow<Local<T>> = flow {
    val d = decoder()
    collect { emit(d.next(it)) }
}

/**
 * Runs [block] as the only write of this store at a time: whether something waits, the base row a precondition
 * names, the direct attempt and its buffering happen in one turn, so two writes neither overtake each other nor
 * send the same version twice. A nested call in the same coroutine runs inside the outer turn. Once called it is not
 * cancelled: leaving the screen ends its ViewModel's scope, and a tapped change must still arrive or be queued.
 */
public suspend fun <R> OfflineStore.serialized(block: suspend () -> R): R {
    if (currentCoroutineContext()[WriteTurn]?.store === this) return block()
    return withContext(NonCancellable) { writeLock.withLock { withContext(WriteTurn(this@serialized)) { block() } } }
}

/** Lets edits a dead process left mid-attempt wait for the server; waits for a running attempt only if there may be some. */
public suspend fun OfflineStore.recoverAttempts() {
    if (attempts.mayHaveLeftovers()) serialized { attempts.recover() }
}

private class WriteTurn(val store: OfflineStore) : AbstractCoroutineContextElement(WriteTurn) {
    companion object Key : CoroutineContext.Key<WriteTurn>
}
