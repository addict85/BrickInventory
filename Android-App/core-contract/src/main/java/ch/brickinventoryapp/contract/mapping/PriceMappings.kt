package ch.brickinventoryapp.contract.mapping

import ch.brickinventoryapp.contract.ConditionValuation
import ch.brickinventoryapp.contract.CurrentByCondition
import ch.brickinventoryapp.contract.CurrentPrice
import ch.brickinventoryapp.contract.PriceByCondition
import ch.brickinventoryapp.contract.PriceHistoryPoint
import ch.brickinventoryapp.contract.PriceHistoryResponse
import ch.brickinventoryapp.contract.SetPriceResponse
import ch.brickinventoryapp.contract.WantedItemPricesResponse
import ch.brickinventoryapp.model.domain.CurrentPerStateView
import ch.brickinventoryapp.model.domain.CurrentPriceView
import ch.brickinventoryapp.model.domain.PriceHistoryPointView
import ch.brickinventoryapp.model.domain.PriceHistoryView
import ch.brickinventoryapp.model.domain.PricePerStateView
import ch.brickinventoryapp.model.domain.SetPriceView
import ch.brickinventoryapp.model.domain.StateValuationView
import ch.brickinventoryapp.model.domain.WantedItemPricesView
import ch.brickinventoryapp.model.domain.asMoney

fun PriceByCondition.asView() = PricePerStateView(
    new = new?.asView(),
    used = used?.asView(),
)

fun ConditionValuation.asView() = StateValuationView(
    marketPrice = marketPrice.asMoney(),
    purchasePrice = purchasePrice.asMoney(),
    pnlPct = pnlPct,
)

fun PriceHistoryResponse.asView() = PriceHistoryView(
    currency = currency,
    historyNew = historyNew.map { it.asView() },
    historyUsed = historyUsed.map { it.asView() },
    byCondition = byCondition.asView(),
    chart = chart.asView(),
    pnlPercent = pnlPercent,
    purchasePrice = purchasePrice.asMoney(),
)

fun PriceHistoryPoint.asView() = PriceHistoryPointView(
    qtyAvgPrice = qtyAvgPrice.asMoney(),
    avgPrice = avgPrice.asMoney(),
)

fun SetPriceResponse.asView() = SetPriceView(
    setNumber = setNumber,
    currency = currency,
    avgPrice = avgPrice.asMoney(),
    qtyAvgPrice = qtyAvgPrice.asMoney(),
    noPrice = noPrice,
    pnlAmount = pnlAmount.asMoney(),
)

fun CurrentPrice.asView() = CurrentPriceView(
    condition = condition,
    avgPrice = avgPrice.asMoney(),
)

fun CurrentByCondition.asView() = CurrentPerStateView(
    new = new?.asView(),
    used = used?.asView(),
)

fun WantedItemPricesResponse.asView() = WantedItemPricesView(
    currency = currency,
    current = current.asView(),
)
