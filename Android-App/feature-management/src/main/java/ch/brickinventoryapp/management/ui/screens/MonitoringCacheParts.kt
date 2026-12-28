package ch.brickinventoryapp.management.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.Prompt
import ch.brickinventoryapp.ui.components.WithTooltip
import ch.brickinventoryapp.ui.components.secondaryButtonBorder
import ch.brickinventoryapp.ui.components.secondaryButtonColors
import ch.brickinventoryapp.ui.components.withFont
import ch.brickinventoryapp.ui.theme.Shapes
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.ui.title
import ch.brickinventoryapp.ui.util.NumericInput

/** The two clear buttons; they only open the confirmation prompt. */
@Composable
internal fun CacheClearButtons(onPrices: () -> Unit, onEverything: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().padding(top = Spacing.tiny),
        horizontalArrangement = Arrangement.spacedBy(Spacing.small),
    ) {
        OutlinedButton(
            onClick = onPrices,
            contentPadding = PaddingValues(horizontal = Spacing.medium, vertical = 6.dp),
            colors = secondaryButtonColors(),
            border = secondaryButtonBorder(),
        ) { Text(stringResource(R.string.monitoring_cache_clear_prices), style = MaterialTheme.typography.labelMedium) }
        OutlinedButton(
            onClick = onEverything,
            contentPadding = PaddingValues(horizontal = Spacing.medium, vertical = 6.dp),
            colors = secondaryButtonColors(),
            border = secondaryButtonBorder(),
        ) { Text(stringResource(R.string.monitoring_cache_clear_all), style = MaterialTheme.typography.labelMedium) }
    }
}

/**
 * Cache duration in hours: shown, or, after „Bearbeiten“, as an input field. The value wraps below
 * its label, because at a 200 % font both together are wider than a phone.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun CacheDurationRow(
    duration: String,
    edit: Boolean,
    onEdit: (Boolean) -> Unit,
    input: String,
    onInput: (String) -> Unit,
    onSave: () -> Unit,
) {
    FlowRow(
        Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        itemVerticalAlignment = Alignment.CenterVertically
    ) {
        Text(
            stringResource(R.string.monitoring_cache_duration),
            Modifier.padding(end = Spacing.small),
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        if (edit) {
            Row(
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                OutlinedTextField(
                    value = input,
                    onValueChange = { onInput(NumericInput.quantity(it)) },
                    suffix = { Text(stringResource(R.string.common_hours_short)) },
                    modifier = Modifier.width(90.dp),
                    singleLine = true,
                    shape = Shapes.tile,
                    keyboardOptions = NumericInput.integerKeyboard()
                )
                FilledTonalButton(
                    onClick = onSave,
                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 6.dp)
                ) { Text(stringResource(R.string.common_ok), style = MaterialTheme.typography.labelMedium) }
                WithTooltip(stringResource(R.string.common_cancel)) {
                    IconButton(onClick = { onEdit(false) }) {
                        Icon(Icons.Default.Close, stringResource(R.string.common_cancel))
                    }
                }
            }
        } else {
            Row(
                horizontalArrangement = Arrangement.spacedBy(Spacing.small),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    stringResource(R.string.monitoring_cache_ttl_hours, duration),
                    fontWeight = FontWeight.SemiBold,
                    style = MaterialTheme.typography.bodyMedium
                )
                WithTooltip(stringResource(R.string.cd_edit_cache_ttl)) {
                    FilledTonalIconButton(
                        onClick = { onEdit(true) },
                    ) { Icon(Icons.Default.Edit, stringResource(R.string.cd_edit_cache_ttl), Modifier.size(withFont(14.dp))) }
                }
            }
        }
    }
}

/** Confirmation prompt before clearing: every rebuild costs requests from the shared daily quota. */
@Composable
internal fun CacheClearQuestion(everything: Boolean, onClose: () -> Unit, clearOn: () -> Unit) {
    // The shared confirmation prompt: it names its title as the heading and window name.
    Prompt(
        title = stringResource(if (everything) R.string.monitoring_cache_clear_all_title else R.string.monitoring_cache_clear_prices_title),
        text = stringResource(R.string.monitoring_cache_clear_hint),
        confirm = stringResource(R.string.monitoring_cache_clear_confirm),
        onConfirm = clearOn,
        onCancel = onClose,
        symbol = Icons.Default.Delete,
    )
}

@Composable
internal fun CacheStatCell(label: String, value: String) {
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        Text(value, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleMedium)
        Text(
            label,
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
    }
}
