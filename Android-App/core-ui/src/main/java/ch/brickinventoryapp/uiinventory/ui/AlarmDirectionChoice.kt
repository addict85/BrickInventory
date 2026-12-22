package ch.brickinventoryapp.uiinventory.ui

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import ch.brickinventoryapp.model.domain.AlarmDirection
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.SegmentChoice

/**
 * A price alert's direction as two segments: both options readable without expanding, and the same
 * words in the set detail, the catalog, the watchlist and the settings.
 */
@Composable
public fun AlarmDirectionChoice(chosen: AlarmDirection, onChoice: (AlarmDirection) -> Unit, modifier: Modifier = Modifier) {
    SegmentChoice(
        options = listOf(
            AlarmDirection.BELOW to stringResource(R.string.detail_alert_chip_below),
            AlarmDirection.OVER to stringResource(R.string.detail_alert_chip_above)
        ),
        chosen = chosen,
        onChoice = onChoice,
        modifier = modifier,
    )
}
