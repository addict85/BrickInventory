package ch.brickinventoryapp.offline

import ch.brickinventoryapp.model.domain.ChartChangeView
import ch.brickinventoryapp.model.domain.ChartPointView
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.FiguresValuationView
import ch.brickinventoryapp.model.domain.FinanceOverviewView
import ch.brickinventoryapp.model.domain.GainRowView
import ch.brickinventoryapp.model.domain.GainSumsView
import ch.brickinventoryapp.model.domain.ManualMinifigView
import ch.brickinventoryapp.model.domain.ManualPartView
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.OverviewCardsView
import ch.brickinventoryapp.model.domain.OverviewChartView
import ch.brickinventoryapp.model.domain.OverviewExcludedView
import ch.brickinventoryapp.model.domain.OverviewPositionsView
import ch.brickinventoryapp.model.domain.OverviewSectionsView
import ch.brickinventoryapp.model.domain.PartsValuationView
import ch.brickinventoryapp.model.domain.PeriodOverview
import ch.brickinventoryapp.model.domain.PriceRangeView
import ch.brickinventoryapp.model.domain.PriceService
import ch.brickinventoryapp.model.domain.ProfitView
import ch.brickinventoryapp.model.domain.SectionSumView
import ch.brickinventoryapp.model.domain.SumsView
import ch.brickinventoryapp.model.domain.TimeTickView
import ch.brickinventoryapp.model.domain.ValuationPurchaseView
import ch.brickinventoryapp.model.domain.ValuationSetView
import ch.brickinventoryapp.model.domain.ValuationView
import ch.brickinventoryapp.model.domain.ValueTickView
import ch.brickinventoryapp.model.json.BrickJson
import ch.brickinventoryapp.offline.testing.OutboxStorage
import ch.brickinventoryapp.offline.testing.StorageInventory
import ch.brickinventoryapp.offline.testing.testOfflineStore
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Test
import java.time.Instant

/**
 * The finance tab's read models live in the store: every field survives its row, amounts to the
 * ten-thousandth, and one period of the overview replaces only itself.
 *
 * Counter-checks (measured red as patches, :core-offline:testDebugUnitTest):
 *   finance-row-prices-swapped   in FinanceRows.profit() current and baseline price swapped →
 *                                red „every field of the finance compartments …“
 *   A                            in FinanceRows.profit() the two one-sided sums swapped → red, the same test
 *   history-replaces-all-periods adoptOne() writes only the new row → red „a period replaces only itself“
 *   overview-row-cards-swapped   in OverviewRows.overview() cost basis and P&L swapped → red „every field …“
 *   B                            in OverviewRows.overview() the service left out of the row → red „every field …“
 *                                and „a service this app does not know stays unnamed“
 *   flag getters constant        pitest: ValuationSetRow.noPrice/mixed, CardsRow.costPartial/valuePartial,
 *                                ChartRow.monthly/enoughHistory, TickRow.monthly return a constant → red
 *                                „every flag keeps the side it was stored with“ (KILLED, SURVIVED before)
 */
class FinanceRowsTest {

    private fun <T : Any> round(domain: Domain<T>, value: T): T = domain.form.decode(BrickJson, domain.form.encode(BrickJson, value))

    private fun m(v: Long) = Money(v)
    private val purchase = ValuationPurchaseView(
        id = 4, condition = Condition.USED, quantity = 2, purchasePrice = m(15_000),
        avgPrice = m(25_000), totalAvg = "5,00", valueTotal = m(50_000), pnlPercent = 3.0,
        createdAt = Instant.parse("2026-01-01T08:00:00Z")
    )

    private val valuation = ValuationView(
        currency = CurrencyCode.CHF,
        condition = Condition.USED,
        cacheTtlHours = 12,
        foreignCurrencyPurchases = 2,
        totals = SumsView("1.00", "2.00", "3.00"),
        sets = listOf(
            ValuationSetView(
                setNumber = "75192-1", addedAt = Instant.parse("2025-12-24T18:00:00Z"), name = "Falke", year = 2017, quantity = 2,
                imageLocal = "l", imageUrl = "u", avgPrice = m(8_000_123), qtyAvgPrice = m(16_000_246), totalQtyAvg = "1600.02",
                totalAvg = "800.01", valueTotal = m(16_000_000), pnlPercent = 12.5, purchasePrice = m(7_000_000), noPrice = true,
                acquisitions = listOf(purchase), mixed = true, error = "kein Preis"
            )
        )
    )

    private val profit = ProfitView(
        currency = CurrencyCode.EUR,
        totals = GainSumsView(
            purchase = "700.00", current = "800.00", pnlPercent = 14.3,
            foreignCurrencyPurchases = 1, grandTotal = "900.00", positions = 3, positionsValued = 2,
            positionsWithoutMarketPrice = 1, positionsWithoutPurchasePrice = 4, baselineCost = "a", baselineMarketValue = "b",
            baselinePnlAmount = "c", costWithoutMarketPrice = "d", marketValueWithoutPurchasePrice = "e"
        ),
        sets = listOf(
            GainRowView(
                setNumber = "75192-1", quantity = 2, currentPrice = m(8_000_000), baselinePrice = m(7_000_000),
                pnlAmount = m(1_000_000), pnlPercent = 14.3, baselinePnlPercent = 10.0,
                tilePrice = m(8_125_000), tilePnlPct = 16.1, tileSource = "bricklink"
            )
        )
    )

    private val parts = PartsValuationView(
        currency = CurrencyCode.CHF,
        valueTotal = m(15_000),
        foreignCurrencyPurchases = 3,
        parts = listOf(
            ManualPartView(
                id = 5,
                partNumber = "3001",
                colorId = 5,
                quantity = 3,
                valueTotal = m(15_000),
                acquisitions = listOf(purchase),
                storage = "Regal"
            )
        )
    )

    private val figures = FiguresValuationView(
        currency = CurrencyCode.EUR,
        valueTotal = m(50_000),
        foreignCurrencyPurchases = 1,
        figs = listOf(ManualMinifigView(id = 6, figNumber = "sw0002", figName = "Leia", quantity = 1, avgPrice = m(50_000)))
    )

    /** Every field with a value of its own, so a swapped or lost field shows. */
    private fun overview(period: String, value: Long) = PeriodOverview(
        period,
        FinanceOverviewView(
            asOf = Instant.parse("2026-11-28T10:00:00Z"),
            currency = CurrencyCode.CHF,
            pricesOldestAt = Instant.parse("2026-11-26T06:00:00Z"),
            cards = OverviewCardsView(
                m(1_000_001),
                m(value),
                m(3_000_003),
                21.8,
                m(4_000_004),
                m(5_000_005),
                costPartial = true,
                valuePartial = false
            ),
            positions = OverviewPositionsView(11, 4, 6, 1, 2, 3),
            excluded = OverviewExcludedView(m(6_000_006), m(7_000_007)),
            sections = OverviewSectionsView(SectionSumView(m(1), m(2)), SectionSumView(m(3), m(4)), SectionSumView(m(5), m(6))),
            priceRange = PriceRangeView(m(8), m(9), m(10)),
            chart = OverviewChartView(
                "max",
                monthly = true,
                enoughHistory = true,
                points = listOf(
                    ChartPointView(Instant.parse("2026-09-04T00:00:00Z"), m(11), 0.0, 0.4),
                    ChartPointView(Instant.parse("2026-11-28T00:00:00Z"), m(12), 1.0, 0.7)
                ),
                xTicks = listOf(TimeTickView(Instant.parse("2026-10-01T00:00:00Z"), 0.32, monthly = true)),
                yTicks = listOf(ValueTickView(m(13), 0.0), ValueTickView(m(14), 1.0)),
                referenceLine = ValueTickView(m(15), 0.06),
                change = ChartChangeView(9.64, Instant.parse("2026-09-04T00:00:00Z"), m(16), m(17))
            ),
            priceService = PriceService.BRICKOWL,
            olderPriceService = PriceService.BRICKLINK
        )
    )

    @Test
    fun `every field of the finance compartments survives the store`() {
        assertEquals(valuation, round(Slots.VALUATION, valuation))
        assertEquals(profit, round(Slots.PROFIT, profit))
        assertEquals(parts, round(Slots.PARTS_VALUATION, parts))
        assertEquals(figures, round(Slots.FIGURES_VALUATION, figures))
        assertEquals(overview("week", 2_000_002), round(Slots.OVERVIEW, overview("week", 2_000_002)))
    }

    /**
     * Rows stored before the switch to value_total carry the subtotal only as text; the finance tab
     * shows it until the next refresh instead of a dash.
     * Counter-check (01.12.2026): the fallback `?: Money.fromText(z.totalValue)` in FinanceRows removed →
     * red here (null instead of 1.50), seen red.
     */
    /** Otherwise the stored amounts would be shown under BrickLink's name after a restart. */
    @Test
    fun `a service this app does not know stays unnamed`() {
        val period = overview("week", 1)
        val unknown = period.copy(overview = period.overview.copy(priceService = null))
        assertEquals(unknown, round(Slots.OVERVIEW, unknown))
    }

    /** The other side of every flag above: a flag that is written only when set must also come back unset. */
    @Test
    fun `every flag keeps the side it was stored with`() {
        val flipped = valuation.copy(sets = valuation.sets.map { it.copy(noPrice = false, mixed = false) })
        assertEquals(flipped, round(Slots.VALUATION, flipped))
        val period = overview("week", 1)
        val view = period.overview
        val other = period.copy(
            overview = view.copy(
                cards = view.cards.copy(costPartial = false, valuePartial = true),
                chart = view.chart.copy(
                    monthly = false,
                    enoughHistory = false,
                    xTicks = view.chart.xTicks.map { it.copy(monthly = false) }
                )
            )
        )
        assertEquals(other, round(Slots.OVERVIEW, other))
    }

    @Test
    fun `a subtotal stored as text before value_total still reads`() {
        val parts = Slots.PARTS_VALUATION.form.decode(BrickJson, """{"currency":"CHF","parts":[],"totalValue":"1.50"}""")
        assertEquals(m(15_000), parts.valueTotal)
        val figures = Slots.FIGURES_VALUATION.form.decode(BrickJson, """{"currency":"EUR","figures":[],"totalValue":"5.00"}""")
        assertEquals(m(50_000), figures.valueTotal)
    }

    @Test
    fun `a period replaces only itself`() = runBlocking {
        val store = testOfflineStore(StorageInventory(), OutboxStorage(), { "a" })
        store.adoptOne(Slots.OVERVIEW, overview("week", 1), "a")
        store.adoptOne(Slots.OVERVIEW, overview("month", 2), "a")
        store.adoptOne(Slots.OVERVIEW, overview("week", 3), "a")
        val stored = store.observe(Slots.OVERVIEW).first().list.associate { it.period to it.overview.cards.marketValue }
        assertEquals(mapOf("month" to m(2), "week" to m(3)), stored)
    }
}
