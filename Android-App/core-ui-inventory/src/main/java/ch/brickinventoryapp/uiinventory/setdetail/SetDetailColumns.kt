package ch.brickinventoryapp.uiinventory.setdetail

import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import ch.brickinventoryapp.model.address.AddressRules
import ch.brickinventoryapp.model.domain.SetView
import ch.brickinventoryapp.ui.components.TabletopSplit
import ch.brickinventoryapp.ui.theme.ReadingWidth
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.ui.twoColumn
import ch.brickinventoryapp.uiinventory.ui.LocalColumnMap

/**
 * Two columns from "expanded" on — image and prices on the left, details, alert and manuals on the right:
 * single-column, a row's label and value sat an arm's length apart on the tablet. Single-column, the prices
 * come before the details: the value is the first question about a set, not the entry date. In tabletop posture
 * the left column (image and prices, read) sits above the fold, the right one (fields, touched) below it.
 */
@Composable
public fun SetDetailColumns(modifier: Modifier, left: LazyListScope.() -> Unit, right: LazyListScope.() -> Unit) {
    val edge = PaddingValues(bottom = Spacing.veryLarge)
    CompositionLocalProvider(LocalColumnMap provides true) {
        TabletopSplit(
            modifier.fillMaxSize(),
            top = { LazyColumn(Modifier.fillMaxSize(), contentPadding = edge) { left() } },
            bottom = { LazyColumn(Modifier.fillMaxSize(), contentPadding = edge) { right() } },
        ) { FlatColumns(left, right) }
    }
}

@Composable
private fun FlatColumns(left: LazyListScope.() -> Unit, right: LazyListScope.() -> Unit) {
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val edge = PaddingValues(bottom = Spacing.veryLarge)
        if (twoColumn(maxWidth.value)) {
            Row(Modifier.fillMaxSize()) {
                CompositionLocalProvider(LocalColumnMap provides true) {
                    LazyColumn(Modifier.weight(1f).fillMaxHeight(), contentPadding = edge) { left() }
                    LazyColumn(Modifier.weight(1f).fillMaxHeight(), contentPadding = edge) { right() }
                }
            }
        } else {
            // One column with a max width for all cards: in portrait on the tablet,
            // the price history (SectionCard, reading width) sat narrower than the tiles above it.
            val lateral = ((maxWidth - DETAIL_COLUMN) / 2).coerceAtLeast(0.dp)
            CompositionLocalProvider(LocalColumnMap provides true) {
                LazyColumn(
                    Modifier.fillMaxSize(),
                    contentPadding = PaddingValues(start = lateral, end = lateral, bottom = Spacing.veryLarge)
                ) {
                    left()
                    right()
                }
            }
        }
    }
}

/** Max width of the single-column detail page: the reading width plus the cards' margin. */
private val DETAIL_COLUMN = ReadingWidth.form + Spacing.large * 2

/** Below the prices: what the set costs elsewhere is the next question after its value. */
public fun LazyListScope.setDetailComparison(set: SetView, addresses: AddressRules, onNoApp: () -> Unit) {
    val url = set.priceComparisonUrl?.takeIf { it.isNotBlank() } ?: setComparisonUrl(set.setNumber, set.name) ?: return
    item(key = "preisvergleich") {
        PriceComparisonButton(
            url,
            addresses,
            onNoApp,
            Modifier.padding(horizontal = Spacing.large, vertical = Spacing.tiny).fillMaxWidth()
        )
    }
}
