package ch.brickinventoryapp.model.domain

// Market prices and their history per condition.

public data class PriceChartView(
    val values: List<PriceSeriesView> = emptyList(),
    val x: List<String> = emptyList(),
)

public data class PriceSeriesView(
    val name: String = "",
    val values: List<PricePointView> = emptyList(),
    val firstRealIndex: Int = 0,
)

public data class PricePointView(
    val x: String = "",
    val price: Money = Money.NULL,
)

public data class PricePerStateView(
    val new: StateValuationView? = null,
    val used: StateValuationView? = null,
) {
    /** The conditions for which there is a valuation, new first. */
    public fun present(): List<Pair<Condition, StateValuationView>> = buildList {
        new?.let { add(Condition.NEW to it) }
        used?.let { add(Condition.USED to it) }
    }
}

public data class StateValuationView(
    val marketPrice: Money? = null,
    val purchasePrice: Money? = null,
    val pnlPct: Double? = null,
)

public data class PriceHistoryView(
    val currency: CurrencyCode = CurrencyCode.NONE,
    val historyNew: List<PriceHistoryPointView> = emptyList(),
    val historyUsed: List<PriceHistoryPointView> = emptyList(),
    val byCondition: PricePerStateView = PricePerStateView(),
    val chart: PriceChartView = PriceChartView(),
    val pnlPercent: Double? = null,
    val purchasePrice: Money? = null,
    val priceService: PriceService? = PriceService.BRICKLINK,
    /** The other service, while the history still shows its prices from before a switch. */
    val olderPriceService: PriceService? = null,
)

public data class PriceHistoryPointView(
    val qtyAvgPrice: Money? = null,
    val avgPrice: Money? = null,
)

public data class SetPriceView(
    val setNumber: String = "",
    val currency: CurrencyCode = CurrencyCode.NONE,
    val avgPrice: Money? = null,
    val qtyAvgPrice: Money? = null,
    val noPrice: Boolean = false,
    /** Market minus the set's average purchase price, from the server; null without either. */
    val pnlAmount: Money? = null,
)

public data class CurrentPriceView(
    val condition: Condition? = null,
    val avgPrice: Money? = null,
)

public data class CurrentPerStateView(
    val new: CurrentPriceView? = null,
    val used: CurrentPriceView? = null,
)

public data class WantedItemPricesView(
    val currency: CurrencyCode = CurrencyCode.NONE,
    val current: CurrentPerStateView = CurrentPerStateView(),
)
