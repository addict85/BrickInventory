package ch.brickinventoryapp.contract.mapping

import ch.brickinventoryapp.contract.PriceChartData
import ch.brickinventoryapp.contract.PriceChartPoint
import ch.brickinventoryapp.contract.PriceChartSeries
import ch.brickinventoryapp.model.domain.PriceChartView
import ch.brickinventoryapp.model.domain.PricePointView
import ch.brickinventoryapp.model.domain.PriceSeriesView
import ch.brickinventoryapp.model.domain.asMoneyRequired

public fun PriceChartData.asView(): PriceChartView = PriceChartView(
    values = values.map { it.asView() },
    x = x,
)

public fun PriceChartSeries.asView(): PriceSeriesView = PriceSeriesView(
    name = name,
    values = values.map { it.asView() },
    firstRealIndex = firstRealIndex,
)

public fun PriceChartPoint.asView(): PricePointView = PricePointView(
    x = x,
    price = y.asMoneyRequired(),
)
