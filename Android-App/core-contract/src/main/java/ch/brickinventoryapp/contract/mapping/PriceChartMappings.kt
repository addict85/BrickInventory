package ch.brickinventoryapp.contract.mapping

import ch.brickinventoryapp.contract.PriceChartData
import ch.brickinventoryapp.contract.PriceChartPoint
import ch.brickinventoryapp.contract.PriceChartSeries
import ch.brickinventoryapp.model.domain.PriceChartView
import ch.brickinventoryapp.model.domain.PricePointView
import ch.brickinventoryapp.model.domain.PriceSeriesView
import ch.brickinventoryapp.model.domain.asMoneyRequired

fun PriceChartData.asView() = PriceChartView(
    values = values.map { it.asView() },
    x = x,
)

fun PriceChartSeries.asView() = PriceSeriesView(
    name = name,
    values = values.map { it.asView() },
    firstRealIndex = firstRealIndex,
)

fun PriceChartPoint.asView() = PricePointView(
    x = x,
    price = y.asMoneyRequired(),
)
