package ch.brickinventoryapp.ui.components

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.calculateStartPadding
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Sort
import androidx.compose.material.icons.filled.Check
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedIconButton
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonColors
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.isSpecified
import androidx.compose.ui.unit.sp
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.theme.Shapes
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.ui.theme.lockedColors

/**
 * Exactly one of two to four equal-ranked options (new | used, falls below | rises above): Material intends
 * the segmented button for this — chips read like filters. With large text the segments stack, so no word
 * breaks and the shape stays the same.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
public fun <T> SegmentChoice(
    options: List<Pair<T, String>>,
    chosen: T,
    onChoice: (T) -> Unit,
    modifier: Modifier = Modifier,
    /** Off, when the choice currently has no effect; the caller says why next to it. */
    enabled: Boolean = true,
) {
    if (LocalDensity.current.fontScale >= LARGE_FONT_SCALE_MIN) {
        SegmentColumn(options, chosen, onChoice, modifier, enabled)
        return
    }
    // Equally tall: if a label wraps to two lines, every segment grows, not only its own.
    SingleChoiceSegmentedButtonRow(modifier.fillMaxWidth().height(IntrinsicSize.Min)) {
        options.forEachIndexed { i, (value, text) ->
            SegmentedButton(
                selected = value == chosen,
                onClick = { onChoice(value) },
                shape = SegmentedButtonDefaults.itemShape(index = i, count = options.size),
                modifier = Modifier.fillMaxHeight(),
                enabled = enabled,
                colors = segmentColors(),
            ) { SegmentLabel(text) }
        }
    }
}

/**
 * Material measures the label with the full inner width and places the checkmark next to it; whatever overflows sticks
 * out on both sides into the padding, at two lines past the edge. The label therefore only gets enough width that the
 * checkmark stays [CHECKMARK_AIR] before the edge. Two lines instead of „Gebr…“ with large text.
 */
@Composable
private fun SegmentLabel(text: String) {
    val edge = SegmentedButtonDefaults.ContentPadding.calculateStartPadding(LocalLayoutDirection.current)
    val deduction = with(LocalDensity.current) {
        (SegmentedButtonDefaults.IconSize + CHECKMARK_GAP - (edge - CHECKMARK_AIR) * 2).roundToPx().coerceAtLeast(0)
    }
    // One word may not break inside itself („Settima-na“): it gets one line and shrinks a little to fit.
    val oneWord = text.trim().none { it.isWhitespace() }
    val size = LocalTextStyle.current.fontSize.takeIf { it.isSpecified } ?: MaterialTheme.typography.labelLarge.fontSize
    Layout({
        Text(
            text,
            maxLines = if (oneWord) 1 else 2,
            softWrap = !oneWord,
            overflow = TextOverflow.Ellipsis,
            textAlign = androidx.compose.ui.text.style.TextAlign.Center,
            autoSize = if (oneWord) TextAutoSize.StepBased(size * MIN_WORD_SCALE, size, WORD_SCALE_STEP) else null,
        )
    }) { parts, c ->
        val width = if (c.hasBoundedWidth) (c.maxWidth - deduction).coerceAtLeast(0) else c.maxWidth
        val rows = parts.single().measure(c.copy(minWidth = 0, maxWidth = width))
        layout(rows.width, rows.height) { rows.place(0, 0) }
    }
}

/** How far a single word shrinks before it is cut off: below this it no longer reads as the same row. */
private const val MIN_WORD_SCALE = 0.75f

private val WORD_SCALE_STEP = 0.5.sp

/** Gap between checkmark and label in Material (SegmentedButton.kt, IconSpacing). */
private val CHECKMARK_GAP = 8.dp

/** This far the checkmark stays at minimum from the edge of the segment. */
internal val CHECKMARK_AIR = 2.dp

/**
 * A switch between views (sets | parts | minifigs) is always segments, never
 * chips that would look like filters. With large text they stack: scrolling
 * sideways, „Minifiguren“ sat outside the frame with nothing pointing to it.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
public fun <T> ViewToggle(
    options: List<Pair<T, String>>,
    chosen: T,
    onChoice: (T) -> Unit,
    modifier: Modifier = Modifier,
) {
    if (LocalDensity.current.fontScale >= LARGE_FONT_SCALE_MIN) {
        if (lowAndLarge()) ChipRow(options, chosen, onChoice, modifier) else SegmentColumn(options, chosen, onChoice, modifier)
        return
    }
    SingleChoiceSegmentedButtonRow(modifier.fillMaxWidth()) {
        options.forEachIndexed { i, (value, text) ->
            SegmentedButton(
                selected = value == chosen,
                onClick = { onChoice(value) },
                shape = SegmentedButtonDefaults.itemShape(index = i, count = options.size),
            ) {
                // Exactly as wide as the word: then an overflow in the text layout really
                // means truncated, not just „room next to the word“ (the segment always
                // reserves space for the checkmark next to it).
                Text(text, Modifier.width(IntrinsicSize.Max), maxLines = 1, softWrap = false)
            }
        }
    }
}

/**
 * Segments stacked, each the full width: rounded at top and bottom, straight
 * in between, edges overlapping. Material only knows the row; this way it stays the same
 * shape (border, checkmark, selection fill) and doesn't become a chip group.
 */
@Composable
private fun <T> SegmentColumn(
    options: List<Pair<T, String>>,
    chosen: T,
    onChoice: (T) -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
) {
    val colors = MaterialTheme.colorScheme
    val locked = lockedColors(colors)
    Column(modifier.fillMaxWidth().selectableGroup()) {
        options.forEachIndexed { i, (value, text) ->
            val selected = value == chosen
            val form = RoundedCornerShape(
                topStart = if (i == 0) COLUMN_ROUNDING else 0.dp,
                topEnd = if (i == 0) COLUMN_ROUNDING else 0.dp,
                bottomStart = if (i == options.lastIndex) COLUMN_ROUNDING else 0.dp,
                bottomEnd = if (i == options.lastIndex) COLUMN_ROUNDING else 0.dp,
            )
            Surface(
                selected = selected,
                onClick = { onChoice(value) },
                enabled = enabled,
                shape = form,
                color = if (!enabled && selected) locked.surface else if (selected) colors.secondaryContainer else colors.surface,
                contentColor = when {
                    !enabled -> if (selected) locked.onSurface else locked.font
                    selected -> colors.onSecondaryContainer
                    else -> colors.onSurface
                },
                border = BorderStroke(1.dp, if (enabled) colors.outline else locked.edge),
                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).offset(y = -(i.dp))
                    .focusFrame(form).semantics { role = Role.RadioButton },
            ) {
                Row(
                    Modifier.padding(horizontal = Spacing.medium, vertical = Spacing.small),
                    horizontalArrangement = Arrangement.Center,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    if (selected) {
                        Icon(Icons.Default.Check, null, Modifier.size(withFont(18.dp)))
                        Spacer(Modifier.width(Spacing.small))
                    }
                    // As wide as the word, like in the row: otherwise the text layout would report
                    // the whole segment width as overflow to the semantics, even though the word fits entirely.
                    Text(text, Modifier.width(IntrinsicSize.Max), style = MaterialTheme.typography.labelLarge)
                }
            }
        }
    }
}

/**
 * The view switch of a low window at large font: one row of radio chips, scrolling sideways. Stacked, the
 * three segments alone took a third of a landscape phone; its width holds all three side by side.
 */
@Composable
private fun <T> ChipRow(options: List<Pair<T, String>>, chosen: T, onChoice: (T) -> Unit, modifier: Modifier = Modifier) {
    Row(
        modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).selectableGroup(),
        horizontalArrangement = Arrangement.spacedBy(Spacing.small),
    ) {
        options.forEach { (value, text) -> ChoiceChip(text, value == chosen, { onChoice(value) }) }
    }
}

/** Segments whose lock state stays readable (lockedColors). */
@Composable
private fun segmentColors(): SegmentedButtonColors {
    val g = lockedColors(MaterialTheme.colorScheme)
    return SegmentedButtonDefaults.colors(
        disabledActiveContainerColor = g.surface,
        disabledActiveContentColor = g.onSurface,
        disabledActiveBorderColor = g.edge,
        disabledInactiveContentColor = g.font,
        disabledInactiveBorderColor = g.edge,
    )
}

/** The ends of a segment row: half-round at 48 dp height. */
private val COLUMN_ROUNDING = 24.dp

/**
 * A filter chip that selects exactly one value, read out as a radio button; the group
 * around it carries `selectableGroup()`. For filters only: a setting is a
 * [SegmentChoice] or a [SelectionField]. The text wraps instead of being truncated.
 */
@Composable
public fun ChoiceChip(text: String, selected: Boolean, onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true) {
    val locked = lockedColors(MaterialTheme.colorScheme)
    // Surface with selected/onClick instead of Modifier.selectable: this keeps the ripple within the chip shape.
    Surface(
        selected = selected,
        onClick = onClick,
        enabled = enabled,
        shape = Shapes.chip,
        color = if (selected) MaterialTheme.colorScheme.secondaryContainer else MaterialTheme.colorScheme.surface,
        contentColor = when {
            !enabled -> locked.font
            selected -> MaterialTheme.colorScheme.onSecondaryContainer
            else -> MaterialTheme.colorScheme.onSurfaceVariant
        },
        border = BorderStroke(
            if (selected) 2.dp else 1.dp,
            when {
                !enabled -> locked.edge
                selected -> MaterialTheme.colorScheme.primary
                else -> MaterialTheme.colorScheme.outline
            }
        ),
        modifier = modifier.heightIn(min = 48.dp).focusFrame(Shapes.chip)
            .semantics { role = Role.RadioButton },
    ) {
        Row(
            Modifier.padding(horizontal = Spacing.medium, vertical = Spacing.small),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp)
        ) {
            if (selected) Icon(Icons.Default.Check, null, Modifier.size(withFont(18.dp)))
            Text(text, style = MaterialTheme.typography.labelLarge)
        }
    }
}

/**
 * Sorting: an icon with a menu, the same shape everywhere (gallery, wishlist,
 * catalog). Sorting narrows nothing and therefore doesn't sit between the
 * filter chips; a dot on the icon says it deviates from [default].
 */
@Composable
public fun <T> SortMenu(
    options: List<Pair<T, String>>,
    chosen: T,
    onChoice: (T) -> Unit,
    modifier: Modifier = Modifier,
    default: T? = null,
) {
    var open by rememberSaveable { mutableStateOf(false) }
    val current = options.firstOrNull { it.first == chosen }?.second ?: ""
    Box(modifier) {
        // The dot is decoration; what it says is already in the button's name.
        BadgedBox(badge = { if (default != null && chosen != default) Badge(Modifier.clearAndSetSemantics {}) }) {
            WithTooltip(stringResource(R.string.sort_menu_cd, current)) {
                OutlinedIconButton(
                    onClick = { open = true },
                    border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                ) {
                    Icon(Icons.AutoMirrored.Filled.Sort, stringResource(R.string.sort_menu_cd, current))
                }
            }
        }
        DropdownMenu(open, { open = false }) {
            // A heading says what the entries are about.
            Text(
                stringResource(R.string.filter_section_sort),
                style = MaterialTheme.typography.labelMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(horizontal = Spacing.medium, vertical = Spacing.small).semantics { heading() }
            )
            options.forEach { (value, text) ->
                DropdownMenuItem(
                    text = { Text(text) },
                    onClick = {
                        open = false
                        if (value != chosen) onChoice(value)
                    },
                    leadingIcon = {
                        if (value == chosen) {
                            Icon(Icons.Default.Check, null, Modifier.size(withFont(18.dp)))
                        } else {
                            Spacer(Modifier.size(18.dp))
                        }
                    },
                    modifier = Modifier.semantics { selected = value == chosen },
                )
            }
        }
    }
}
