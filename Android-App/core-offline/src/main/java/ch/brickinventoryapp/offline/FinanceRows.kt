package ch.brickinventoryapp.offline

import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.FiguresValuationView
import ch.brickinventoryapp.model.domain.GainRowView
import ch.brickinventoryapp.model.domain.GainSumsView
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.PartsValuationView
import ch.brickinventoryapp.model.domain.ProfitView
import ch.brickinventoryapp.model.domain.SumsView
import ch.brickinventoryapp.model.domain.ValuationSetView
import ch.brickinventoryapp.model.domain.ValuationView
import ch.brickinventoryapp.model.util.parseInstant
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/*
 * The store form of the finance tab's read models, version 1. Amounts lie as ten-thousandths
 * (Money), not as Double: these rows are new and need not match an older server model.
 */

@Serializable
internal data class ValuationRow(
    val currency: CurrencyCode = CurrencyCode.EUR,
    val condition: Condition = Condition.NEW,
    val cacheTtlHours: Int? = null,
    val foreignCurrencyPrices: Int = 0,
    val sets: List<ValuationSetRow> = emptyList(),
    val min: String = "0.00",
    val avg: String = "0.00",
    val max: String = "0.00",
)

@Serializable
internal data class ValuationSetRow(
    val setNumber: String,
    val addedAt: String? = null,
    val name: String? = null,
    val year: Int? = null,
    val quantity: Int = 1,
    val imageLocal: String? = null,
    val imageUrl: String? = null,
    val avgPrice: Long? = null,
    val qtyAvgPrice: Long? = null,
    val totalQtyAvg: String? = null,
    val totalAvg: String? = null,
    val valueTotal: Long? = null,
    val pnlPercent: Double? = null,
    val purchasePrice: Long? = null,
    val noPrice: Boolean = false,
    val acquisitions: List<ValuationPurchaseRow> = emptyList(),
    val mixed: Boolean = false,
    val error: String? = null,
    val purchaseTotal: Long? = null,
)

@Serializable
internal data class PartsValuationRow(
    val currency: CurrencyCode = CurrencyCode.EUR,
    val parts: List<ManualPartRow> = emptyList(),
    /** Rows written before valueTotal: the same amount as text. */
    val totalValue: String? = null,
    val valueTotal: Long? = null,
    val foreignCurrencyPrices: Int = 0,
)

@Serializable
internal data class FiguresValuationRow(
    val currency: CurrencyCode = CurrencyCode.EUR,
    val figures: List<ManualMinifigRow> = emptyList(),
    /** Rows written before valueTotal: the same amount as text. */
    val totalValue: String? = null,
    val valueTotal: Long? = null,
    val foreignCurrencyPrices: Int = 0,
)

@Serializable
internal data class ProfitRow(
    val currency: CurrencyCode = CurrencyCode.EUR,
    val totals: GainSumsRow,
    val sets: List<GainRow> = emptyList(),
)

@Serializable
internal data class GainRow(
    val setNumber: String,
    val quantity: Int = 1,
    val currentPrice: Long? = null,
    val baselinePrice: Long? = null,
    val pnlAmount: Long? = null,
    val pnlPercent: Double? = null,
    val baselinePnlPercent: Double? = null,
    val tilePrice: Long? = null,
    val tilePnlPct: Double? = null,
    val tileSource: String? = null,
)

@Serializable
internal data class GainSumsRow(
    val purchase: String,
    val current: String,
    val pnlPercent: Double? = null,
    val foreignCurrencyPrices: Int = 0,
    val grandTotal: String? = null,
    val positions: Int? = null,
    val positionsValued: Int? = null,
    val positionsWithoutMarketPrice: Int? = null,
    val positionsWithoutPurchasePrice: Int? = null,
    @SerialName("basisCostBasis") val baselineCost: String? = null,
    @SerialName("basisMarketValue") val baselineMarketValue: String? = null,
    @SerialName("basisPnlAmount") val baselinePnlAmount: String? = null,
    @SerialName("withoutMarketPriceCostBasis") val costWithoutMarketPrice: String? = null,
    @SerialName("withoutPurchasePriceMarketValue") val marketValueWithoutPurchasePrice: String? = null,
)

private fun Money?.row() = this?.tenThousandths

private fun Long?.money() = this?.let(::Money)

internal object FinanceRows {

    fun valuation(v: ValuationView) = ValuationRow(
        v.currency,
        v.condition,
        v.cacheTtlHours,
        v.foreignCurrencyPurchases,
        v.sets.map { s ->
            ValuationSetRow(
                s.setNumber, s.addedAt?.toString(), s.name, s.year, s.quantity, s.imageLocal, s.imageUrl,
                s.avgPrice.row(), s.qtyAvgPrice.row(), s.totalQtyAvg, s.totalAvg, s.valueTotal.row(), s.pnlPercent,
                s.purchasePrice.row(), s.noPrice, s.acquisitions.map(ManualRows::purchase), s.mixed, s.error,
                s.purchaseTotal.row()
            )
        },
        v.totals.min,
        v.totals.avg,
        v.totals.max
    )

    fun valuation(row: ValuationRow) = ValuationView(
        row.currency,
        row.condition,
        row.cacheTtlHours,
        row.foreignCurrencyPrices,
        row.sets.map { s ->
            ValuationSetView(
                s.setNumber, parseInstant(s.addedAt), s.name, s.year, s.quantity, s.imageLocal, s.imageUrl,
                s.avgPrice.money(), s.qtyAvgPrice.money(), s.totalQtyAvg, s.totalAvg, s.valueTotal.money(), s.pnlPercent,
                s.purchasePrice.money(), s.noPrice, s.acquisitions.map(ManualRows::purchase), s.mixed, s.error,
                s.purchaseTotal.money()
            )
        },
        SumsView(row.min, row.avg, row.max)
    )

    fun partsValuation(v: PartsValuationView) =
        PartsValuationRow(v.currency, v.parts.map(ManualRows::manualPart), null, v.valueTotal.row(), v.foreignCurrencyPurchases)

    fun partsValuation(row: PartsValuationRow) =
        PartsValuationView(
            row.currency,
            row.parts.map(ManualRows::manualPart),
            row.valueTotal.money() ?: Money.fromText(row.totalValue),
            row.foreignCurrencyPrices
        )

    fun figuresValuation(v: FiguresValuationView) =
        FiguresValuationRow(v.currency, v.figs.map(ManualRows::manualMinifig), null, v.valueTotal.row(), v.foreignCurrencyPurchases)

    fun figuresValuation(row: FiguresValuationRow) =
        FiguresValuationView(
            row.currency,
            row.figures.map(ManualRows::manualMinifig),
            row.valueTotal.money() ?: Money.fromText(row.totalValue),
            row.foreignCurrencyPrices
        )

    fun profit(v: ProfitView) = ProfitRow(
        v.currency,
        v.totals.let { t ->
            GainSumsRow(
                t.purchase, t.current, t.pnlPercent, t.foreignCurrencyPurchases, t.grandTotal, t.positions,
                t.positionsValued, t.positionsWithoutMarketPrice, t.positionsWithoutPurchasePrice, t.baselineCost,
                t.baselineMarketValue, t.baselinePnlAmount, t.costWithoutMarketPrice, t.marketValueWithoutPurchasePrice
            )
        },
        v.sets.map { g ->
            GainRow(
                g.setNumber, g.quantity, g.currentPrice.row(), g.baselinePrice.row(),
                g.pnlAmount.row(), g.pnlPercent, g.baselinePnlPercent, g.tilePrice.row(), g.tilePnlPct, g.tileSource
            )
        }
    )

    fun profit(row: ProfitRow) = ProfitView(
        row.currency,
        row.totals.let { t ->
            GainSumsView(
                t.purchase, t.current, t.pnlPercent, t.foreignCurrencyPrices, t.grandTotal, t.positions,
                t.positionsValued, t.positionsWithoutMarketPrice, t.positionsWithoutPurchasePrice, t.baselineCost,
                t.baselineMarketValue, t.baselinePnlAmount, t.costWithoutMarketPrice, t.marketValueWithoutPurchasePrice
            )
        },
        row.sets.map { g ->
            GainRowView(
                g.setNumber, g.quantity, g.currentPrice.money(), g.baselinePrice.money(),
                g.pnlAmount.money(), g.pnlPercent, g.baselinePnlPercent, g.tilePrice.money(), g.tilePnlPct, g.tileSource
            )
        }
    )
}
