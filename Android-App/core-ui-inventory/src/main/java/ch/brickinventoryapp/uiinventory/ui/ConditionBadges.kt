package ch.brickinventoryapp.uiinventory.ui

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.withFont
import ch.brickinventoryapp.ui.theme.BrickSay
import ch.brickinventoryapp.ui.theme.BrickSayText
import ch.brickinventoryapp.ui.theme.LocalIsBrickTheme
import ch.brickinventoryapp.ui.theme.Shapes
import ch.brickinventoryapp.ui.theme.Spacing

/**
 * One badge per captured condition. `condition` is an aggregate with a single value and would hide the
 * new-condition entry next to a used one. Which ones exist is decided by the server (`conditions`); older
 * responses without the field fall back to `condition`.
 */
@Composable
public fun ConditionBadges(conditions: List<Condition>, fallback: Condition? = null, exceptionOnly: Boolean = false) {
    val list = if (conditions.isNotEmpty()) conditions else listOf(fallback ?: Condition.NEW)
    // On a tile, new is the rule: a badge on every card was noise. It is only read out there,
    // and the exception („Gebraucht“) stays visible — as on the web page.
    if (exceptionOnly && list.all { it == Condition.NEW }) {
        val said = stringResource(R.string.condition_new)
        Box(Modifier.semantics { contentDescription = said })
        return
    }
    Row(horizontalArrangement = Arrangement.spacedBy(3.dp)) {
        list.forEach { ConditionBadge(it) }
    }
}

@Composable
internal fun ConditionBadge(condition: Condition) {
    val isUsed = condition == Condition.USED
    // Sage only in the light stone theme: in the dark theme, the light pill glowed on the dark card.
    val isBrick = LocalIsBrickTheme.current && MaterialTheme.colorScheme.surface.luminance() > 0.5f
    val bgColor = when {
        isUsed  -> MaterialTheme.colorScheme.secondaryContainer
        isBrick -> BrickSay
        else    -> MaterialTheme.colorScheme.primaryContainer
    }
    val fgColor = when {
        isUsed  -> MaterialTheme.colorScheme.onSecondaryContainer
        isBrick -> BrickSayText
        else    -> MaterialTheme.colorScheme.onPrimaryContainer
    }
    Surface(
        shape = Shapes.tag,
        color = bgColor
    ) {
        Text(
            if (isUsed) stringResource(R.string.condition_used) else stringResource(R.string.condition_new),
            Modifier.padding(horizontal = 6.dp, vertical = 1.dp),
            style = MaterialTheme.typography.labelSmall,
            fontWeight = FontWeight.SemiBold,
            color = fgColor
        )
    }
}

/**
 * Replacement-part badge in the shape of [ConditionBadge], but in a calm
 * fill color: a replacement part is secondary information, not a condition.
 */
@Composable
public fun SparePartBadge(modifier: Modifier = Modifier) {
    Surface(shape = Shapes.tag, color = MaterialTheme.colorScheme.surfaceVariant, modifier = modifier) {
        Text(
            stringResource(R.string.parts_spare_tag),
            Modifier.padding(horizontal = 6.dp, vertical = 1.dp),
            style = MaterialTheme.typography.labelSmall,
            fontWeight = FontWeight.SemiBold,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
    }
}

/**
 * A piece of information in chip form, not tappable: an AssistChip with an empty
 * onClick looks like a button, is read out as one, and does nothing.
 */
@Composable
public fun InfoBadge(text: String, modifier: Modifier = Modifier, icon: androidx.compose.ui.graphics.vector.ImageVector? = null) {
    Surface(
        shape = Shapes.chip,
        color = MaterialTheme.colorScheme.secondaryContainer,
            contentColor = MaterialTheme.colorScheme.onSecondaryContainer,
        modifier = modifier
    ) {
        Row(
            Modifier.padding(horizontal = Spacing.small, vertical = Spacing.tiny),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.tiny)
        ) {
            if (icon != null) Icon(icon, null, Modifier.size(withFont(16.dp)))
            Text(text, style = MaterialTheme.typography.labelMedium)
        }
    }
}
