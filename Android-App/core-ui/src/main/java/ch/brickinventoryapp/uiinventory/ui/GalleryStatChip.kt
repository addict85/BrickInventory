package ch.brickinventoryapp.uiinventory.ui

import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ExpandLess
import androidx.compose.material.icons.filled.ExpandMore
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.largeFont
import ch.brickinventoryapp.ui.theme.Shapes
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.ui.util.fmtInt

/**
 * A key figure as text: number bold, label next to it. No surface of its own — the
 * bold pills looked like buttons but did nothing. Number and word from one
 * plural, otherwise it read „1 Exemplare“; read out together as one finding.
 */
@Composable
public fun GalleryStatChip(count: Int, plural: Int, detail: String? = null) {
    val number = fmtInt(count)
    val text = pluralStringResource(plural, count, number)
    // With large text, the breakdown goes on its own row: in the row it broke
    // right in the middle of the parenthesis („40 /einzeln“).
    val separator = if (largeFont()) "\n(" else "\u2002("
    // The breakdown small in the same row: as a second row below, the key
    // figure would be wider than its value and leave a gap before the next one.
    val small = MaterialTheme.typography.labelSmall.fontSize
    val place = text.indexOf(number)
    Text(
        buildAnnotatedString {
            if (place < 0) {
                append(text)
            } else {
                append(text, 0, place)
                withStyle(SpanStyle(fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.onSurface)) { append(number) }
                append(text, place + number.length, text.length)
            }
            if (detail != null) {
                withStyle(SpanStyle(fontSize = small)) {
                    append(separator)
                    append(detail.split(DIVIDER).joinToString(DIVIDER) { inseparable(it) })
                    append(')')
                }
            }
        },
        Modifier.semantics(mergeDescendants = true) {},
        style = MaterialTheme.typography.bodyMedium,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
}

/** Number and word stay together („42 aus Sets“); the row may only wrap between the parts. */
private fun inseparable(text: String) = text.replace(' ', '\u00A0')

private const val DIVIDER = " · "

/**
 * The key figures above sets, parts, figures and in the detail — a calm surface (surfaceContainerLow, without
 * border or shadow), so none of them looks like a control. They wrap, even at 200%: a scrolling row shows
 * only part of them with large text, and an arrow at the edge is hard to tap.
 *
 * [collapsible]: from [COMPACT_FONT] on only the first row shows, with a toggle for the rest. Above a list the
 * card otherwise took a fifth of the screen at 200 % before the first entry.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
public fun MetricsSeries(modifier: Modifier = Modifier, collapsible: Boolean = false, content: @Composable () -> Unit) {
    val compact = collapsible && LocalDensity.current.fontScale >= COMPACT_FONT
    var open by rememberSaveable { mutableStateOf(false) }
    Surface(modifier.fillMaxWidth(), shape = Shapes.bar, color = MaterialTheme.colorScheme.surfaceContainerLow) {
        Row(verticalAlignment = Alignment.Top) {
            FlowRow(
                Modifier.weight(1f).padding(
                    start = Spacing.edge,
                    end = if (compact) 0.dp else Spacing.edge,
                    top = Spacing.small,
                    bottom = Spacing.small,
                ),
                horizontalArrangement = Arrangement.spacedBy(Spacing.large),
                verticalArrangement = Arrangement.spacedBy(Spacing.tiny),
                maxLines = if (compact && !open) 1 else Int.MAX_VALUE,
            ) { content() }
            if (compact) MetricsToggle(open) { open = !open }
        }
    }
}

/** Shows the hidden figures or folds them away; TalkBack hears the state. */
@Composable
private fun MetricsToggle(open: Boolean, onToggle: () -> Unit) {
    val label = stringResource(if (open) R.string.metrics_collapse else R.string.metrics_expand)
    val state = stringResource(if (open) R.string.state_expanded else R.string.state_collapsed)
    IconButton(onClick = onToggle, modifier = Modifier.semantics { stateDescription = state }) {
        Icon(if (open) Icons.Default.ExpandLess else Icons.Default.ExpandMore, contentDescription = label)
    }
}

/** From this text size on a collapsible key-figure card starts folded ([MetricsSeries]). */
public const val COMPACT_FONT: Float = 1.5f

/**
 * „144 aus Sets · 250 einzeln“ under the parts count, as in the web app — only when
 * there are individually captured parts; otherwise the row would just be the number above it again.
 */
@Composable
public fun partsBreakdown(fromSets: Int?, single: Int?): String? =
    if (fromSets != null && single != null && single > 0) {
        stringResource(R.string.parts_breakdown, fmtInt(fromSets), fmtInt(single))
    } else {
        null
    }
