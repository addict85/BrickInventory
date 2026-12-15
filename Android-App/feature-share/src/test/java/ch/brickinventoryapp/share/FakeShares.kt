package ch.brickinventoryapp.share

import ch.brickinventoryapp.dataapi.share.ReceivedShare
import ch.brickinventoryapp.dataapi.share.SharePage
import ch.brickinventoryapp.dataapi.share.ShareRepository
import ch.brickinventoryapp.dataapi.share.ShareResult
import ch.brickinventoryapp.dataapi.share.SharedCatalogFacts
import ch.brickinventoryapp.dataapi.share.SharedContent
import ch.brickinventoryapp.dataapi.share.SharedInstruction
import ch.brickinventoryapp.dataapi.share.SharedPartsFacts
import ch.brickinventoryapp.dataapi.share.SharedPartsQuery
import ch.brickinventoryapp.dataapi.share.SharedPdf
import ch.brickinventoryapp.dataapi.share.SharedSetDetail
import ch.brickinventoryapp.dataapi.share.SharedSetsPage
import ch.brickinventoryapp.dataapi.share.SharedSetsQuery
import ch.brickinventoryapp.dataapi.share.SharedView
import ch.brickinventoryapp.dataapi.share.SharedWantedDetail
import ch.brickinventoryapp.model.domain.ComponentHeaderView
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.FigureView
import ch.brickinventoryapp.model.domain.FiguresValuationView
import ch.brickinventoryapp.model.domain.FinanceOverviewView
import ch.brickinventoryapp.model.domain.ManualMinifigView
import ch.brickinventoryapp.model.domain.ManualPartView
import ch.brickinventoryapp.model.domain.MetricsView
import ch.brickinventoryapp.model.domain.MinifigsMetricsView
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.Origin
import ch.brickinventoryapp.model.domain.OverviewCardsView
import ch.brickinventoryapp.model.domain.OverviewChartView
import ch.brickinventoryapp.model.domain.OverviewExcludedView
import ch.brickinventoryapp.model.domain.OverviewPositionsView
import ch.brickinventoryapp.model.domain.OverviewSectionsView
import ch.brickinventoryapp.model.domain.PartView
import ch.brickinventoryapp.model.domain.PartsMetricsView
import ch.brickinventoryapp.model.domain.PartsValuationView
import ch.brickinventoryapp.model.domain.PriceHistoryView
import ch.brickinventoryapp.model.domain.PurchaseView
import ch.brickinventoryapp.model.domain.SectionSumView
import ch.brickinventoryapp.model.domain.SetPriceView
import ch.brickinventoryapp.model.domain.SetView
import ch.brickinventoryapp.model.domain.TilePrice
import ch.brickinventoryapp.model.domain.UsageView
import ch.brickinventoryapp.model.domain.UsingSetView
import ch.brickinventoryapp.model.domain.ValuationSetView
import ch.brickinventoryapp.model.domain.ValuationView
import ch.brickinventoryapp.model.domain.WantedItemView
import ch.brickinventoryapp.model.domain.WantedSort
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

/** A share server in memory: each answer is a field a test sets; [calls] records what the screens asked. */
internal class FakeShares : ShareRepository, SharedContent {
    var share = ReceivedShare(
        "s1",
        "brick.example",
        null,
        "Anna",
        setOf(SharedView.SETS, SharedView.FINANCES),
        true,
        "2027-03-12T10:00:00Z",
        CurrencyCode.CHF,
    )
    private val stored = MutableStateFlow(listOf(share))
    override val shares: StateFlow<List<ReceivedShare>> = stored

    val calls = mutableListOf<String>()
    var info: ShareResult<ReceivedShare>? = null
    var stats: ShareResult<MetricsView> = ShareResult.Ok(MetricsView(1, 1, 2, 50, 3))
    var sets: ShareResult<SharedSetsPage> = ShareResult.Ok(page(listOf(aSet("75001-1", "Geteiltes Set"))))

    /** The answer for pages after the first; null answers every page with [sets]. */
    var laterSets: ShareResult<SharedSetsPage>? = null
    var lastSetsQuery: SharedSetsQuery? = null

    var parts: ShareResult<SharePage<PartView>> = ShareResult.Ok(
        SharePage(
            listOf(PartView("3001", partName = "Stein 2x4", colorId = 5, colorName = "Red", colorHex = "C91A09", totalQuantity = 7)),
            1
        ),
    )
    var lastPartsQuery: SharedPartsQuery? = null
    var manualParts: ShareResult<SharePage<ManualPartView>> = ShareResult.Ok(SharePage(emptyList(), 0))
    var partsFacts: ShareResult<SharedPartsFacts> = ShareResult.Ok(
        SharedPartsFacts(PartsMetricsView(1, 1, 7, 7, 0), emptyList(), emptyList())
    )
    var minifigs: ShareResult<SharePage<FigureView>> = ShareResult.Ok(
        SharePage(listOf(FigureView("sw0001a", figName = "Battle Droid", quantity = 3)), 1)
    )
    var manualMinifigs: ShareResult<SharePage<ManualMinifigView>> = ShareResult.Ok(SharePage(emptyList(), 0))
    var minifigStats: ShareResult<MinifigsMetricsView> = ShareResult.Ok(MinifigsMetricsView(1, 3, 0))
    var usage: ShareResult<UsageView> = ShareResult.Ok(
        UsageView(
            ComponentHeaderView("3001", name = "Stein 2x4", colorName = "Red", totalQuantity = 7),
            listOf(UsingSetView("75001-1", "Geteiltes Set", 4))
        ),
    )
    var wanted: ShareResult<SharePage<WantedItemView>> = ShareResult.Ok(
        SharePage(
            listOf(
                WantedItemView("75313-1", name = "AT-AT", year = 2021, marketPrice = Money.fromText("799.00"), currency = CurrencyCode.CHF)
            ),
            1
        ),
    )
    var wantedItem: ShareResult<SharedWantedDetail> = ShareResult.Ok(
        SharedWantedDetail(
            listOf(WantedItemView("75313-1", name = "AT-AT", year = 2021, currency = CurrencyCode.CHF)),
            PriceHistoryView(currency = CurrencyCode.CHF),
            SharedCatalogFacts("Star Wars", 6785, 9, "https://www.bricklink.com/v2/catalog/catalogitem.page?S=75313-1", null),
        ),
    )
    var overview: ShareResult<FinanceOverviewView> = ShareResult.Ok(overview())
    var valuedSets: ShareResult<ValuationView> = ShareResult.Ok(
        ValuationView(
            CurrencyCode.CHF,
            sets = listOf(ValuationSetView("75001-1", name = "Geteiltes Set", valueTotal = Money.fromText("120.50")))
        ),
    )
    var valuedParts: ShareResult<PartsValuationView> = ShareResult.Ok(PartsValuationView(CurrencyCode.CHF, emptyList(), null))
    var valuedMinifigs: ShareResult<FiguresValuationView> = ShareResult.Ok(FiguresValuationView(CurrencyCode.CHF, emptyList(), null))
    var set: ShareResult<SharedSetDetail> = ShareResult.Ok(
        SharedSetDetail(
            aSet("75001-1", "Geteiltes Set"),
            SetPriceView("75001-1", CurrencyCode.CHF, avgPrice = Money.fromText("120.50")),
            null,
            listOf(
                SharedInstruction(7, "Heft 1", "https://example.org/a.pdf", hasFile = true),
                SharedInstruction(8, "Heft 2", "https://example.org/b", hasFile = false),
                // The owner's own one, with the same id as a catalog one: only `manual` tells them apart.
                SharedInstruction(7, "Eigenes Heft", "/api/v2/share/sets/75001-1/uploads/7", hasFile = true, manual = true),
            ),
        ),
    )
    var history: ShareResult<PriceHistoryView> = ShareResult.Ok(PriceHistoryView(currency = CurrencyCode.CHF))
    var purchases: ShareResult<List<PurchaseView>> = ShareResult.Ok(emptyList())
    var requestCode: ShareResult<Unit> = ShareResult.Ok(Unit)
    var confirm: ShareResult<ReceivedShare> = ShareResult.Ok(share)
    var imageBytes: ByteArray? = null

    override suspend fun find(host: String, token: String): String? = null
    override suspend fun requestCode(host: String, fingerprint: String?, token: String) = requestCode.also { calls += "open" }
    override suspend fun confirm(
        host: String,
        fingerprint: String?,
        token: String,
        code: String
    ) = confirm.also { calls += "confirm $code" }
    override suspend fun info(id: String) = (info ?: ShareResult.Ok(share)).also { calls += "info" }
    override suspend fun remove(id: String) {
        calls += "remove $id"
        stored.value = stored.value.filterNot { it.id == id }
    }

    override suspend fun stats(id: String) = stats.also { calls += "stats" }
    override suspend fun sets(id: String, query: SharedSetsQuery, page: Int): ShareResult<SharedSetsPage> {
        calls += "sets $page"
        lastSetsQuery = query
        return laterSets?.takeIf { page > 1 } ?: sets
    }
    override suspend fun set(id: String, setNumber: String) = set.also { calls += "set $id $setNumber" }
    override suspend fun setPriceHistory(id: String, setNumber: String) = history.also { calls += "history $setNumber" }
    override suspend fun setPurchases(id: String, setNumber: String) = purchases.also { calls += "purchases $setNumber" }
    override suspend fun parts(id: String, query: SharedPartsQuery, page: Int): ShareResult<SharePage<PartView>> {
        calls += "parts $page"
        lastPartsQuery = query
        return parts
    }
    override suspend fun partsFacts(id: String) = partsFacts.also { calls += "parts facts" }
    override suspend fun manualParts(id: String, search: String, page: Int) = manualParts.also { calls += "manual parts" }
    override suspend fun part(id: String, partNumber: String, colorId: Int) = usage.also { calls += "part $partNumber $colorId" }
    override suspend fun minifigs(id: String, search: String, source: Origin?, page: Int) = minifigs.also { calls += "minifigs $page" }
    override suspend fun minifigStats(id: String) = minifigStats.also { calls += "minifig stats" }
    override suspend fun manualMinifigs(id: String, search: String, page: Int) = manualMinifigs.also { calls += "manual minifigs" }
    override suspend fun minifig(id: String, figNumber: String) = usage.also { calls += "minifig $figNumber" }
    override suspend fun wanted(id: String, search: String, condition: Condition?, sort: WantedSort, page: Int) =
        wanted.also { calls += "wanted ${condition?.identifier ?: "-"} ${sort.identifier} $page" }
    override suspend fun wantedItem(id: String, setNumber: String) = wantedItem.also { calls += "wanted item $setNumber" }
    override suspend fun financeOverview(id: String, period: String) = overview.also { calls += "overview $period" }
    override suspend fun valuedSets(id: String, search: String, sort: String) = valuedSets.also { calls += "valued sets" }
    override suspend fun valuedParts(id: String, search: String, sort: String) = valuedParts.also { calls += "valued parts" }
    override suspend fun valuedMinifigs(id: String, search: String, sort: String) = valuedMinifigs.also { calls += "valued minifigs" }
    override suspend fun instructionPdf(pdf: SharedPdf, progress: (Long, Long) -> Unit): ByteArray = error("the viewer loads it")
    override suspend fun image(id: String, address: String): ByteArray? = imageBytes.also { calls += "image $address" }

    companion object {
        fun aSet(number: String, name: String, quantity: Int = 1) =
            SetView(number, name = name, year = 2020, theme = "Probe", pieces = 50, quantity = quantity, condition = Condition.NEW)

        fun page(sets: List<SetView>, total: Int = sets.size, prices: Map<String, TilePrice> = emptyMap()) =
            SharedSetsPage(sets, prices, total, listOf("Probe", "Star Wars"), CurrencyCode.CHF)

        fun overview(costBasis: Money? = null) = FinanceOverviewView(
            asOf = null,
            currency = CurrencyCode.CHF,
            pricesOldestAt = null,
            cards = OverviewCardsView(
                costBasis,
                Money.fromText("120.50")!!,
                null,
                null,
                Money.NULL,
                Money.fromText("120.50")!!,
                false,
                false
            ),
            positions = OverviewPositionsView(1, 1, 0, 1, 0, 0),
            excluded = OverviewExcludedView(Money.NULL, Money.NULL),
            sections = OverviewSectionsView(
                SectionSumView(Money.NULL, Money.NULL),
                SectionSumView(Money.NULL, Money.NULL),
                SectionSumView(Money.NULL, Money.NULL)
            ),
            priceRange = null,
            chart = OverviewChartView("1y", monthly = true, enoughHistory = false, emptyList(), emptyList(), emptyList(), null, null),
        )
    }
}
