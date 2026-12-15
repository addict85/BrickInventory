package ch.brickinventoryapp.uiinventory.gallery

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.*
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.SetView
import ch.brickinventoryapp.model.domain.TilePrice
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.largeFont
import ch.brickinventoryapp.ui.theme.LocalIsBrickTheme
import ch.brickinventoryapp.ui.theme.LocalIsColorSlotsTheme
import ch.brickinventoryapp.ui.theme.LocalIsGloss
import ch.brickinventoryapp.ui.theme.LocalIsStudTheme
import ch.brickinventoryapp.ui.theme.slotsTone
import ch.brickinventoryapp.ui.util.fmtInt
import ch.brickinventoryapp.ui.util.fmtPercent
import ch.brickinventoryapp.ui.util.rememberTileImageWithFallback
import coil3.ImageLoader
import coil3.compose.AsyncImagePainter
import kotlinx.coroutines.launch

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
public fun SetCard(
    set: SetView,
    serverUrl: String,
    imageLoader: ImageLoader,
    onClick: (String) -> Unit,
    /** Position in the tile wall — only for the cap color of the `noppe` design. */
    position: Int = 0,
    /** Market price and P&L; if both are missing, the purchase price shows (as in the web). */
    price: TilePrice? = null,
    currency: CurrencyCode = CurrencyCode.EUR,
    /** Is this set's detail open next to it? Then the tile gets a border. */
    picked: Boolean = false,
    /** As a list row instead of a tile; the grid decides it by font size and columns. */
    row: Boolean = largeFont(),
    /** A change to this set waits for the server (added or counted offline). */
    waiting: Boolean = false,
) {
    // Preview image via the server, with fallback to full resolution as long as
    // the `_thumb` file is missing (the server generates it after a CSV import)
    // — like data-orig in the web app; see util/ImageFallback.kt.
    val (imageUrl, onImageError) = rememberTileImageWithFallback(serverUrl, set.imageLocal, set.imageUrl)

    // One delayed retry after a load error: right after
    // entering, the image is often not ready yet on the server, and Coil never retries
    // a failed request on its own. Tied to set number and address,
    // so a reused tile counts anew; memoryCacheKeyExtra("retry", …)
    var retryNonce by remember(set.setNumber, imageUrl) { mutableStateOf(0) }
    val scope = rememberCoroutineScope()

    val isBrick = LocalIsBrickTheme.current
    val isStud = LocalIsStudTheme.current
    val isGloss = LocalIsGloss.current
    // In the `farbfaecher` design, every tile carries its theme's tone as a stripe, as
    // in the catalog. The gallery only knows the name; the same name gives the same tone.
    val tone = if (LocalIsColorSlotsTheme.current) {
        slotsTone(set.theme?.hashCode())
    } else {
        null
    }
    val look = TileLook(isBrick, isStud, isGloss, tone, row)

    // In the list row, the badges move from the image into the text: the image is too small there.
    val pct = price?.pnlPct
    val amount = tileMarketPrice(price)
    // What the badges on the image say, TalkBack reads at the end of the tile: the name comes first.
    val pnlAnnouncement = if (pct != null && amount != null) {
        stringResource(
            if (pct >= 0) R.string.gallery_pnl_profit else R.string.gallery_pnl_loss,
            fmtPercent(pct)
        )
    } else {
        null
    }
    val quantityAnnouncement = if (set.quantity > 1) {
        pluralStringResource(
            R.plurals.gallery_stat_units,
            set.quantity,
            fmtInt(set.quantity)
        )
    } else {
        null
    }
    val pnl: (@Composable () -> Unit)? = if (pct != null && amount != null) {
        (
            {
                PnlBadge(pct)
            }
            )
    } else {
        null
    }
    val quantity: (@Composable () -> Unit)? = if (set.quantity > 1) {
        (
            {
                QuantityBadge(set)
            }
            )
    } else {
        null
    }
    val waitingBadge: (@Composable () -> Unit)? = if (waiting) ({ WaitingBadge() }) else null
    val badges = TileBadges(pnl, quantity, waitingBadge)
    val waitingAnnouncement = if (waiting) stringResource(R.string.gallery_waiting_cd) else null

    // The image area; without badges in the row and rounded on the left instead of the top.
    val canvas: @Composable (Modifier) -> Unit = { surface ->
        TileImage(
            surface,
            set,
            TileImageSource(imageUrl, imageLoader, retryNonce),
            look,
            badges,
            onState = { st ->
                if (st is coil3.compose.AsyncImagePainter.State.Error && retryNonce == 0) {
                    // Delayed, not on the same moment: right after
                    // entering, the server is still only generating the
                    // preview.
                    scope.launch {
                        kotlinx.coroutines.delay(1000)
                        retryNonce = 1
                    }
                } else if (st is coil3.compose.AsyncImagePainter.State.Error) {
                    // The second attempt also failed — now fall back
                    // to the full resolution (a missing
                    // _thumb file is the most common reason).
                    onImageError()
                }
            }
        )
    }
    val texts: @Composable (Modifier) -> Unit = { column ->
        TileTexts(
            column,
            set,
            look,
            badges,
            TileMoney(amount, currency),
            listOfNotNull(pnlAnnouncement, quantityAnnouncement, waitingAnnouncement)
        )
    }
    TileFrame(look, position, picked, onClick = { onClick(set.setNumber) }, canvas = canvas, texts = texts)
}

/**
 * The tile's amount: always the market price, never the purchase price. Tiles that
 * switched silently between both made neighbors incomparable; the server marks its
 * purchase-price fallback with source "purchase".
 */
public fun tileMarketPrice(price: TilePrice?): Money? =
    price?.takeIf { it.source != "purchase" }?.amount?.takeIf { it.positive }
