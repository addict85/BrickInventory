package ch.brickinventoryapp.share.ui.screens

import androidx.compose.runtime.Composable
import androidx.compose.ui.tooling.preview.Preview
import ch.brickinventoryapp.dataapi.share.ReceivedShare
import ch.brickinventoryapp.dataapi.share.SharePage
import ch.brickinventoryapp.dataapi.share.SharedCatalogFacts
import ch.brickinventoryapp.dataapi.share.SharedInstruction
import ch.brickinventoryapp.dataapi.share.SharedPartsFacts
import ch.brickinventoryapp.dataapi.share.SharedSetDetail
import ch.brickinventoryapp.dataapi.share.SharedSetsPage
import ch.brickinventoryapp.dataapi.share.SharedView
import ch.brickinventoryapp.dataapi.share.SharedWantedDetail
import ch.brickinventoryapp.model.address.AddressRules
import ch.brickinventoryapp.model.domain.ChartChangeView
import ch.brickinventoryapp.model.domain.ChartPointView
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.FigureView
import ch.brickinventoryapp.model.domain.FinanceOverviewView
import ch.brickinventoryapp.model.domain.MetricsView
import ch.brickinventoryapp.model.domain.MinifigsMetricsView
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.OverviewCardsView
import ch.brickinventoryapp.model.domain.OverviewChartView
import ch.brickinventoryapp.model.domain.OverviewExcludedView
import ch.brickinventoryapp.model.domain.OverviewPositionsView
import ch.brickinventoryapp.model.domain.OverviewSectionsView
import ch.brickinventoryapp.model.domain.PartView
import ch.brickinventoryapp.model.domain.PartsMetricsView
import ch.brickinventoryapp.model.domain.PriceChartView
import ch.brickinventoryapp.model.domain.PriceHistoryView
import ch.brickinventoryapp.model.domain.PricePointView
import ch.brickinventoryapp.model.domain.PriceSeriesView
import ch.brickinventoryapp.model.domain.PurchaseView
import ch.brickinventoryapp.model.domain.SectionSumView
import ch.brickinventoryapp.model.domain.SetPriceView
import ch.brickinventoryapp.model.domain.SetView
import ch.brickinventoryapp.model.domain.TilePrice
import ch.brickinventoryapp.model.domain.TimeTickView
import ch.brickinventoryapp.model.domain.ValuationSetView
import ch.brickinventoryapp.model.domain.ValuationView
import ch.brickinventoryapp.model.domain.ValueTickView
import ch.brickinventoryapp.model.domain.WantedItemView
import ch.brickinventoryapp.share.ui.viewmodel.Loaded
import ch.brickinventoryapp.share.ui.viewmodel.Paged
import ch.brickinventoryapp.share.ui.viewmodel.RedeemUiState
import ch.brickinventoryapp.share.ui.viewmodel.ShareProblem
import ch.brickinventoryapp.share.ui.viewmodel.ShareUiState
import ch.brickinventoryapp.share.ui.viewmodel.SharedSetState
import ch.brickinventoryapp.ui.preview.PreviewFrame
import ch.brickinventoryapp.ui.preview.previewActions
import ch.brickinventoryapp.ui.preview.previewImageLoader
import java.time.Instant

// The guest screens with the owner's sample data of the owner's previews, so both can be laid side by side;
// Roborazzi photographs every preview (build-logic, PreviewScreenshotConvention).

private val chf = CurrencyCode("CHF")

private fun m(v: Double) = Money.from(v)!!

private val share = ReceivedShare(
    id = "s1",
    host = "brick.example",
    fingerprint = null,
    ownerName = "Anna",
    views = setOf(SharedView.SETS, SharedView.PARTS, SharedView.MINIFIGS, SharedView.WANTED, SharedView.FINANCES),
    showPurchasePrices = true,
    expiresAt = "2027-03-12T10:00:00Z",
    currency = chf,
)

private val home = ShareUiState(share = share, views = share.views.toList(), view = SharedView.SETS, loading = false)

@Composable
private fun env(showPrices: Boolean = true) = GuestEnv("https://brick.example", previewImageLoader(), chf, showPrices)

private val sets = listOf(
    SetView(
        "10305-1",
        name = "Lion Knights' Castle",
        year = 2022,
        theme = "Icons",
        pieces = 4514,
        minifigs = 22,
        condition = Condition.NEW,
        avgPurchasePrice = Money.fromText("349.90"),
    ),
    SetView(
        "42115-1",
        name = "Lamborghini Sián FKP 37",
        year = 2020,
        theme = "Technic",
        pieces = 3696,
        condition = Condition.USED,
        quantity = 2
    ),
    SetView("21318-1", name = "Tree House", year = 2019, theme = "Ideas", pieces = 3036, minifigs = 4),
)

private val gallery = GuestGalleryState(
    sets = Paged(
        SharedSetsPage(sets, mapOf("10305-1" to TilePrice(m(412.0), 17.7, "market")), sets.size, listOf("Icons", "Ideas", "Technic"), chf),
        page = 1,
        loading = false,
    ),
    stats = Loaded(
        MetricsView(totalSets = 3, totalQuantity = 4, totalInstructions = 0, totalParts = 11246, totalMinifigs = 26),
        loading = false
    ),
)

private val galleryActions = GuestGalleryActions({}, {}, {}, {}, {}, {})

@Composable
private fun Home(state: ShareUiState, content: @Composable (SharedView) -> Unit) =
    ShareScreen(state, onSelect = {}, onRetry = {}, onRemove = {}, area = content)

@Preview(name = "guest-sets", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Preview(name = "guest-sets-fr", widthDp = 411, heightDp = 891, locale = "fr-rCH")
@Preview(name = "guest-sets-it", widthDp = 411, heightDp = 891, locale = "it-rCH")
@Composable
private fun GuestSetsPreview() = PreviewFrame { Home(home) { GuestGallery(gallery, env(), galleryActions) } }

@Preview(name = "guest-sets-dark", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun GuestSetsDarkPreview() = PreviewFrame(dark = true) { Home(home) { GuestGallery(gallery, env(), galleryActions) } }

@Preview(name = "guest-sets-font200", widthDp = 411, heightDp = 891, locale = "de-rCH", fontScale = 2f)
@Composable
private fun GuestSetsLargeFontPreview() = PreviewFrame { Home(home) { GuestGallery(gallery, env(), galleryActions) } }

/** The owner's frame on a tablet and a phone on its side: the side bar instead of the bottom bar. */
@Preview(name = "guest-sets-tablet", widthDp = 1280, heightDp = 800, locale = "de-rCH")
@Preview(name = "guest-sets-landscape", widthDp = 891, heightDp = 411, locale = "de-rCH")
@Composable
private fun GuestSetsWidePreview() = PreviewFrame { Home(home) { GuestGallery(gallery, env(), galleryActions) } }

@Preview(name = "guest-sets-only", widthDp = 411, heightDp = 891, locale = "en")
@Composable
private fun GuestSetsOnlyPreview() = PreviewFrame {
    Home(home.copy(views = listOf(SharedView.SETS))) { GuestGallery(gallery, env(showPrices = false), galleryActions) }
}

private val parts = listOf(
    PartView("3001", partName = "Brick 2 x 4", colorId = 5, colorName = "Red", colorHex = "C91A09", totalQuantity = 48),
    PartView("3020", partName = "Plate 2 x 4", colorId = 1, colorName = "Blue", colorHex = "0055BF", totalQuantity = 12),
    PartView(
        "3062b",
        partName = "Brick Round 1 x 1",
        colorId = 14,
        colorName = "Yellow",
        colorHex = "F2CD37",
        totalQuantity = 3,
        isSpare = true
    ),
)

@Preview(name = "guest-parts", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun GuestPartsPreview() = PreviewFrame {
    val state = GuestPartsState(
        parts = Paged(SharePage(parts, parts.size), page = 1, loading = false),
        manual = Loaded(SharePage(emptyList(), 0), loading = false),
        facts = Loaded(SharedPartsFacts(PartsMetricsView(3, 3, 63, 63, 0), emptyList(), emptyList()), loading = false),
    )
    Home(home.copy(view = SharedView.PARTS)) {
        GuestParts(state, env(), GuestPartsActions(GuestListControls({}, {}, {}, {}, {}), {}, {}, {}, { _, _ -> }, { _, _ -> }))
    }
}

@Preview(name = "guest-minifigs", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun GuestMinifigsPreview() = PreviewFrame {
    val figs =
        listOf(FigureView("sw0001a", figName = "Battle Droid", quantity = 3), FigureView("cas432", figName = "Lion Knight", quantity = 2))
    val state = GuestMinifigsState(
        figs = Paged(SharePage(figs, figs.size), page = 1, loading = false),
        manual = Loaded(SharePage(emptyList(), 0), loading = false),
        stats = Loaded(MinifigsMetricsView(2, 5, 0), loading = false),
    )
    val actions = GuestMinifigsActions(GuestListControls({}, {}, {}, {}, {}), {}, {})
    Home(home.copy(view = SharedView.MINIFIGS)) { GuestMinifigs(state, env(), actions) }
}

private val wanted = listOf(
    WantedItemView("75313-1", name = "AT-AT", year = 2021, numParts = 6785, marketPrice = Money.fromText("799.00"), currency = chf),
    WantedItemView(
        "10497-1",
        condition = Condition.USED,
        name = "Galaxy Explorer",
        year = 2022,
        numParts = 1254,
        currency = chf,
        owned = true
    ),
)

@Preview(name = "guest-wanted", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun GuestWantedPreview() = PreviewFrame {
    Home(home.copy(view = SharedView.WANTED)) {
        GuestWanted(
            GuestWantedState(items = Paged(SharePage(wanted, wanted.size, chf), page = 1, loading = false)),
            env(),
            GuestWantedActions({}, {}, {}, {}, {}, { _, _ -> }),
        )
    }
}

/** The owner's preview overview: three months of curve, a cost basis below it, a partial basis. */
private val overview = FinanceOverviewView(
    asOf = Instant.parse("2026-11-28T09:30:00Z"), currency = chf, pricesOldestAt = Instant.parse("2026-11-26T06:00:00Z"),
    cards = OverviewCardsView(m(1529.98), m(1863.9), m(333.92), 21.8, m(1968.94), m(1908.9), costPartial = true, valuePartial = true),
    positions = OverviewPositionsView(11, 4, 6, 1, 2, 0),
    excluded = OverviewExcludedView(m(438.96), m(45.0)),
    sections = OverviewSectionsView(SectionSumView(m(1929.94), m(1908.9)), SectionSumView(m(30.0), m(0.0)), SectionSumView(m(9.0), m(0.0))),
    priceRange = null,
    chart = OverviewChartView(
        "max",
        monthly = true,
        enoughHistory = true,
        points = listOf(
            ChartPointView(Instant.parse("2026-09-04T00:00:00Z"), m(1700.0), 0.0, 0.4),
            ChartPointView(Instant.parse("2026-10-31T00:00:00Z"), m(1800.0), 0.67, 0.6),
            ChartPointView(Instant.parse("2026-11-28T00:00:00Z"), m(1863.9), 1.0, 0.7278),
        ),
        xTicks = listOf(
            TimeTickView(Instant.parse("2026-10-01T00:00:00Z"), 0.3214, true),
            TimeTickView(Instant.parse("2026-11-01T00:00:00Z"), 0.6905, true),
        ),
        yTicks = listOf(ValueTickView(m(1500.0), 0.0), ValueTickView(m(1750.0), 0.5), ValueTickView(m(2000.0), 1.0)),
        referenceLine = ValueTickView(m(1529.98), 0.06),
        change = ChartChangeView(9.64, Instant.parse("2026-09-04T00:00:00Z"), m(1700.0), m(1863.9)),
    ),
)

@Preview(name = "guest-finances", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun GuestFinancesPreview() = PreviewFrame {
    val valued = ValuationView(
        currency = chf,
        sets = listOf(
            ValuationSetView("75192-1", name = "Millennium Falcon", quantity = 1, valueTotal = m(899.0), purchasePrice = m(749.0))
        ),
    )
    val state = GuestFinancesState(overview = Loaded(overview, loading = false), sets = Loaded(valued, loading = false))
    Home(home.copy(view = SharedView.FINANCES)) {
        GuestFinances(state, env(), GuestFinancesActions({}, {}, {}, {}, GuestFinanceRows({}, { _, _ -> }, {})))
    }
}

/** Two months of the new condition, as the owner's set-detail screenshot shows them. */
private val history = PriceHistoryView(
    currency = chf,
    chart = PriceChartView(
        values = listOf(PriceSeriesView("N", listOf(PricePointView("2026-08-01", m(790.0)), PricePointView("2026-10-01", m(812.5))))),
        x = listOf("2026-08-01", "2026-10-01"),
    ),
)

@Preview(name = "guest-set", widthDp = 411, heightDp = 1400, locale = "de-rCH")
@Composable
private fun GuestSetPreview() = PreviewFrame {
    val detail = SharedSetDetail(
        SetView(
            "75192-1",
            name = "Millennium Falcon",
            year = 2017,
            theme = "Star Wars",
            pieces = 7541,
            minifigs = 8,
            condition = Condition.NEW,
            avgPurchasePrice = m(749.0)
        ),
        SetPriceView("75192-1", chf, avgPrice = m(899.0)),
        20.0,
        listOf(
            SharedInstruction(1, "Anleitung 75192-1 Heft 1", "https://www.lego.com/cdn/product-assets/75192_1.pdf", hasFile = true),
            SharedInstruction(2, null, "https://lego.brickinstructions.com/lego_instructions/set/75192/", hasFile = false),
            SharedInstruction(1, "Eigenes Heft", "/api/v2/share/sets/75192-1/uploads/1", hasFile = true, manual = true),
        ),
    )
    val purchases = listOf(PurchaseView(0, 1, purchasePrice = m(749.0), createdAt = Instant.parse("2025-05-04T00:00:00Z")))
    SharedSetScreen(
        SharedSetState(
            Loaded(detail, loading = false),
            Loaded(history, loading = false),
            Loaded(purchases, loading = false)
        ),
        "75192-1",
        env(),
        previewActions<AddressRules>(),
        {},
        {},
        {},
    )
}

@Preview(name = "guest-wanted-detail", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun GuestWantedDetailPreview() = PreviewFrame {
    val detail =
        SharedWantedDetail(
            wanted.take(1),
            history,
            SharedCatalogFacts("Star Wars", 6785, 9, "https://www.bricklink.com", null)
        )
    GuestWantedScreen(Loaded(detail, loading = false), "75313-1", Condition.NEW, env(), previewActions<AddressRules>(), {}, {})
}

@Preview(name = "share-ended", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun ShareEndedPreview() = PreviewFrame { Home(home.copy(problem = ShareProblem.Ended(expired = false))) {} }

@Preview(name = "share-offline", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun ShareOfflinePreview() = PreviewFrame {
    Home(home) { GuestGallery(GuestGalleryState(sets = Paged(loading = false, failure = ShareProblem.Offline)), env(), galleryActions) }
}

@Preview(name = "share-redeem", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun RedeemPreview() = PreviewFrame { RedeemScreen(RedeemUiState("brick.example"), {}, {}, {}) }

@Preview(name = "share-redeem-code", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Preview(name = "share-redeem-code-font200", widthDp = 411, heightDp = 891, locale = "de-rCH", fontScale = 2f)
@Composable
private fun RedeemCodePreview() = PreviewFrame {
    RedeemScreen(RedeemUiState("brick.example", codeSent = true, problem = ShareProblem.WrongCode), {}, {}, {})
}

@Preview(name = "share-received", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun ReceivedPreview() = PreviewFrame {
    ReceivedScreen(listOf(share, share.copy(id = "s2", ownerName = "Beat", host = "nas.local:8443")), {}, {}, {})
}

@Preview(name = "share-received-dark", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun ReceivedDarkPreview() = PreviewFrame(dark = true) { ReceivedScreen(listOf(share), {}, {}, {}) }

@Preview(name = "share-received-empty", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun ReceivedEmptyPreview() = PreviewFrame { ReceivedScreen(emptyList(), {}, {}, {}) }
