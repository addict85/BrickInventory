package ch.brickinventoryapp.login.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import ch.brickinventoryapp.ui.components.outsideTheSystemBars
import ch.brickinventoryapp.ui.theme.ReadingWidth
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.ui.theme.centeredUntil

/**
 * Brand and form of sign-in and setup: scrollable and centered as long as it fits (with a
 * keyboard or large font the main button would otherwise sit below the fold), side by side
 * in landscape from [ACROSS_TWO_COLUMN]. [body] learns whether it stands in the wide half.
 */
@Composable
internal fun TwoPartLayout(
    partPadding: Dp,
    singlePadding: PaddingValues,
    header: @Composable ColumnScope.() -> Unit,
    /**
     * Side by side only: the main action, pinned below the scrolling body. A landscape phone is too low for
     * the form, and „Weiter“ sat below the fold; standing alone, [body] carries it itself.
     */
    pinned: (@Composable ColumnScope.() -> Unit)? = null,
    body: @Composable ColumnScope.(wide: Boolean) -> Unit,
) {
    // Before sign-in no Scaffold paints the theme: without its own background the window
    // background of the system theme shows between the cards (light behind „Dunkel“).
    BoxWithConstraints(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background).outsideTheSystemBars()) {
        // In Row and Column lambdas, BoxWithConstraints's receiver is locked (DslMarker).
        val height = maxHeight
        if (maxWidth > height && maxWidth >= ACROSS_TWO_COLUMN) {
            Row(
                Modifier.fillMaxSize().centeredUntil(ReadingWidth.form * 2)
                    .padding(horizontal = Spacing.huge),
                horizontalArrangement = Arrangement.spacedBy(Spacing.huge),
            ) {
                Column(
                    Modifier.weight(1f).verticalScroll(rememberScrollState()).heightIn(min = height)
                        .padding(vertical = partPadding),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.Center,
                    content = header
                )
                if (pinned == null) {
                    Column(
                        Modifier.weight(1f).verticalScroll(rememberScrollState()).heightIn(min = height)
                            .padding(vertical = partPadding),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.Center
                    ) {
                        body(true)
                    }
                } else {
                    PinnedColumn(Modifier.weight(1f), pinned) { body(true) }
                }
            }
        } else {
            Column(
                modifier = Modifier.verticalScroll(rememberScrollState()).heightIn(min = height)
                    .centeredUntil(ReadingWidth.form)
                    .padding(singlePadding),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.Center,
            ) {
                header()
                body(false)
            }
        }
    }
}

/** The form from the top, scrolling, with [pinned] below it and above the keyboard. */
@Composable
private fun PinnedColumn(modifier: Modifier, pinned: @Composable ColumnScope.() -> Unit, body: @Composable ColumnScope.() -> Unit) {
    Column(modifier.fillMaxHeight().imePadding()) {
        Column(
            Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(top = Spacing.large, bottom = Spacing.medium),
            horizontalAlignment = Alignment.CenterHorizontally,
            content = body
        )
        Column(Modifier.fillMaxWidth().padding(bottom = Spacing.large), content = pinned)
    }
}

/** From this width on, in landscape, brand and form sit side by side. */
private val ACROSS_TWO_COLUMN = 840.dp
