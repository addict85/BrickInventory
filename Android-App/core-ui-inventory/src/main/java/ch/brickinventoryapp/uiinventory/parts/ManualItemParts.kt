package ch.brickinventoryapp.uiinventory.parts

import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.colorTranslator
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.ui.util.fmtMoney
import ch.brickinventoryapp.uiinventory.ui.ValueTiles
import coil3.ImageLoader

// The top of a manually entered part's or figure's detail, which the owner and a share's guest see alike.

/** What the head of a manual entry's detail names: the number, the colour (parts) or BrickLink's number (figures). */
public class ManualItemFacts(
    public val isFig: Boolean,
    public val number: String,
    public val title: String,
    public val colorName: String?,
    public val blFigNumber: String?,
)

/** Image and key figures, the same as for a part from a set. */
@Composable
public fun ManualItemHeader(facts: ManualItemFacts, imageUrl: String?, imageLoader: ImageLoader, onZoom: () -> Unit) {
    val labelNumber = stringResource(if (facts.isFig) R.string.detail_fig_number else R.string.detail_part_number)
    val labelColor = stringResource(R.string.detail_color)
    val color = colorTranslator()
    val chips = buildList {
        add(labelNumber to facts.number)
        facts.colorName?.let { add(labelColor to color(it)) }
        facts.blFigNumber?.let { add("BrickLink" to it) }
    }
    PartDetailHeader(
        imageUrl,
        imageLoader,
        facts.title,
        isPart = !facts.isFig,
        chips,
        onZoom = onZoom,
        Modifier.padding(horizontal = Spacing.large, vertical = Spacing.medium)
    )
}

/** The same words as in the set detail: market, purchase price and gain of the entry. */
@Composable
public fun ManualValueTiles(market: Money?, purchase: Money?, pnl: Double?, currency: CurrencyCode) {
    ValueTiles(
        market = market?.let { fmtMoney(it, currency) } ?: stringResource(R.string.gallery_card_no_market),
        purchase = purchase?.let { fmtMoney(it, currency) } ?: stringResource(R.string.detail_purchase_none),
        pnl = pnl,
        modifier = Modifier.padding(horizontal = Spacing.large).padding(bottom = Spacing.medium),
    )
}
