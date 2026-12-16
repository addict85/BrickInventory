package ch.brickinventoryapp.contract.mapping

import ch.brickinventoryapp.contract.GuestSetResponse
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.SetPriceView
import ch.brickinventoryapp.model.domain.asMoney

/**
 * The set detail's market price as the owner's price route gives it: the tile's market price, and the gain in
 * money only where the share shows purchase prices (an older server sends none, and the tile shows the percent).
 */
public fun GuestSetResponse.priceView(): SetPriceView {
    val market = set.marketPrice.asMoney()
    return SetPriceView(set.setNumber, CurrencyCode(currency), avgPrice = market, noPrice = market == null, pnlAmount = pnlAmount.asMoney())
}
