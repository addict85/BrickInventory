package ch.brickinventoryapp.share.ui.screens

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyGridScope
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.SearchOff
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.share.ui.viewmodel.ShareProblem
import ch.brickinventoryapp.ui.components.EmptySymbol
import ch.brickinventoryapp.ui.components.ErrorHint
import ch.brickinventoryapp.ui.components.HintText
import ch.brickinventoryapp.ui.components.StateHint
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.uistate.ErrorAction
import ch.brickinventoryapp.uistate.ErrorClass
import ch.brickinventoryapp.uistate.Load
import coil3.ImageLoader

/**
 * What every guest area draws with: the address the owner's composables put before a server path, the share's
 * image loader, the owner's currency, and whether the share shows purchase prices.
 */
public class GuestEnv(
    public val serverUrl: String,
    public val imageLoader: ImageLoader,
    public val currency: CurrencyCode,
    public val showPrices: Boolean,
)

/** A failed fetch of one area, with „try again“; offline reads as the owner's offline hint. */
@Composable
internal fun AreaFailure(problem: ShareProblem, onRetry: () -> Unit, modifier: Modifier = Modifier) {
    StateHint(modifier) {
        when (problem) {
            ShareProblem.Offline -> ErrorHint(null, onRetry, ErrorClass.OFFLINE, ErrorAction.RETRY)
            is ShareProblem.Other -> ErrorHint(problem.message.ifBlank { null }, onRetry, ErrorClass.UNKNOWN, ErrorAction.RETRY)
            else -> {
                // Ended, session gone, certificate: the share's own sentence, so a detail page says what its share says.
                val text = problemText(problem, "")
                HintText(text.symbol, text.title, text.text.ifBlank { null })
                OutlinedButton(onClick = onRetry) { Text(stringResource(R.string.common_retry)) }
            }
        }
    }
}

/** A failed part of an area as the owner's partial-load line takes it. */
internal fun ShareProblem.asLoad(): Load.Failure = when (this) {
    ShareProblem.Offline -> Load.Failure(ErrorClass.OFFLINE, Message.Resource(R.string.error_offline_title))
    is ShareProblem.Other -> Load.Failure(
        ErrorClass.UNKNOWN,
        message.takeIf { it.isNotBlank() }?.let { Message.Text(it) } ?: Message.Resource(R.string.share_failed),
    )
    else -> Load.Failure(ErrorClass.UNKNOWN, Message.Resource(R.string.share_failed))
}

/** No hit for a search or filter: the owner's sentence, with what was typed. */
@Composable
internal fun NoHits(search: String) {
    StateHint {
        EmptySymbol(Icons.Default.SearchOff)
        Text(stringResource(R.string.gallery_no_results, search), fontWeight = FontWeight.SemiBold)
    }
}

/**
 * The end of a list that has more rows: composed once it scrolls into view, it asks for the next page, as the
 * owner's lists load further without a tap.
 */
internal fun LazyGridScope.loadMore(more: Boolean, loadingMore: Boolean, size: Int, onMore: () -> Unit) {
    if (!more && !loadingMore) return
    item(key = "guest-more", span = { GridItemSpan(maxLineSpan) }) {
        Box(Modifier.fillMaxWidth().padding(Spacing.large).testTag("guest-more"), Alignment.Center) {
            CircularProgressIndicator(Modifier.size(24.dp))
        }
        LaunchedEffect(size) { onMore() }
    }
}
