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
import ch.brickinventoryapp.model.domain.PriceService
import ch.brickinventoryapp.model.domain.SetPriceView
import ch.brickinventoryapp.model.domain.StateValuationView
import ch.brickinventoryapp.model.domain.WantedItemPricesView
import ch.brickinventoryapp.model.domain.asMoney

public fun PriceByCondition.asView(): PricePerStateView = PricePerStateView(
    new = new?.asView(),
    used = used?.asView(),
)

public fun ConditionValuation.asView(): StateValuationView = StateValuationView(
    marketPrice = marketPrice.asMoney(),
    purchasePrice = purchasePrice.asMoney(),
    pnlPct = pnlPct,
)

public fun PriceHistoryResponse.asView(): PriceHistoryView = PriceHistoryView(
    currency = currency,
    historyNew = historyNew.map { it.asView() },
    historyUsed = historyUsed.map { it.asView() },
    byCondition = byCondition.asView(),
    chart = chart.asView(),
    pnlPercent = pnlPercent,
    purchasePrice = purchasePrice.asMoney(),
    priceService = PriceService.from(priceService),
    olderPriceService = PriceService.older(olderPriceService),
)

public fun PriceHistoryPoint.asView(): PriceHistoryPointView = PriceHistoryPointView(
    qtyAvgPrice = qtyAvgPrice.asMoney(),
    avgPrice = avgPrice.asMoney(),
)

public fun SetPriceResponse.asView(): SetPriceView = SetPriceView(
    setNumber = setNumber,
    currency = currency,
    avgPrice = avgPrice.asMoney(),
    qtyAvgPrice = qtyAvgPrice.asMoney(),
    noPrice = noPrice,
    pnlAmount = pnlAmount.asMoney(),
)

public fun CurrentPrice.asView(): CurrentPriceView = CurrentPriceView(
    condition = condition,
    avgPrice = avgPrice.asMoney(),
)

public fun CurrentByCondition.asView(): CurrentPerStateView = CurrentPerStateView(
    new = new?.asView(),
    used = used?.asView(),
)

public fun WantedItemPricesResponse.asView(): WantedItemPricesView = WantedItemPricesView(
    currency = currency,
    current = current.asView(),
)
