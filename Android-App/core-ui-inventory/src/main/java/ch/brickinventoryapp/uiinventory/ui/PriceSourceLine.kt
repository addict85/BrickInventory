package ch.brickinventoryapp.uiinventory.ui

import androidx.annotation.StringRes
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import ch.brickinventoryapp.model.domain.PriceService
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.ui.util.openExtern

/**
 * Names the service the market prices beside it come from, with the link its terms ask for. [older] is
 * the other one, whose prices from before a switch are still in the history: its terms ask for the same.
 */
@Composable
public fun PriceSourceLine(service: PriceService?, older: PriceService?, modifier: Modifier = Modifier) {
    if (service == null && older == null) return
    Column(modifier) {
        if (service != null) SourceLink(R.string.price_source, service)
        if (older != null) SourceLink(R.string.price_source_older, older)
    }
}

@Composable
private fun SourceLink(@StringRes sentence: Int, service: PriceService) {
    val ctx = LocalContext.current
    Text(
        stringResource(sentence, service.label),
        Modifier
            .clickable(role = Role.Button, onClickLabel = stringResource(R.string.cd_website_open)) { openExtern(ctx, service.url) }
            .heightIn(min = 48.dp)
            .wrapContentHeight(Alignment.CenterVertically)
            .padding(horizontal = Spacing.small),
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        textDecoration = TextDecoration.Underline,
    )
}
