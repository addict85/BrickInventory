package ch.brickinventoryapp.uiinventory.outbox

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.window.DialogProperties
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.EntryValues
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.largeFont
import ch.brickinventoryapp.ui.components.windowEdge
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.ui.theme.windowSurface
import ch.brickinventoryapp.ui.util.fmtMoneyOrDash

/** Server and own values side by side, only for the fields the edit sets. */
@Composable
internal fun CompareDialog(h: HeldChange, currency: CurrencyCode, onApply: () -> Unit, onDrop: () -> Unit, onClose: () -> Unit) {
    val title = stringResource(R.string.outbox_compare_title, h.target)
    AlertDialog(
        onDismissRequest = onClose,
        properties = DialogProperties(usePlatformDefaultWidth = false),
        modifier = Modifier.windowEdge().semantics { paneTitle = title },
        containerColor = windowSurface(),
        title = { Text(title, Modifier.semantics { heading() }) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(Spacing.small)) {
                CompareLine("", stringResource(R.string.outbox_compare_server), stringResource(R.string.outbox_compare_mine), head = true)
                for ((label, server, mine) in comparison(h.mine, h.server, currency)) CompareLine(label, server, mine)
                Text(
                    stringResource(R.string.outbox_compare_hint),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        },
        confirmButton = { TextButton(onClick = onApply) { Text(stringResource(R.string.outbox_apply_anyway)) } },
        // Both decisions are final; whoever only wanted to look leaves with a neutral button, not with a guess
        // whether tapping outside decides something.
        dismissButton = {
            TextButton(onClick = onClose) { Text(stringResource(R.string.detail_close)) }
            TextButton(onClick = onDrop) { Text(stringResource(R.string.outbox_discard_confirm)) }
        },
    )
}

/**
 * One row of the comparison. TalkBack reads a data row as one sentence with the column names
 * („Anzahl: Server 3, dieses Gerät 4“): merged, it only said „Anzahl, 3, 4“ and left the order to be guessed.
 */
@Composable
private fun CompareLine(label: String, server: String, mine: String, head: Boolean = false) {
    val weight = if (head) FontWeight.SemiBold else FontWeight.Normal
    val spoken = stringResource(R.string.outbox_compare_row_cd, label, server, mine)
    val reading = if (head) {
        Modifier.semantics(mergeDescendants = true) {}
    } else {
        Modifier.clearAndSetSemantics { contentDescription = spoken }
    }
    // At large font a third of the width breaks amounts and words; the label then takes a line of its own.
    val stacked = largeFont()
    Column(Modifier.fillMaxWidth().then(reading)) {
        if (stacked && !head) CompareLabel(label)
        Row(horizontalArrangement = Arrangement.spacedBy(Spacing.small)) {
            if (!stacked) CompareLabel(label, Modifier.weight(1f))
            Text(server, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium, fontWeight = weight)
            Text(mine, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium, fontWeight = weight)
        }
    }
}

@Composable
private fun CompareLabel(label: String, modifier: Modifier = Modifier) {
    Text(label, modifier, style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.SemiBold)
}

/** (field, server, this device) for every field the own edit sets; a delete compares the entry itself. */
@Composable
private fun comparison(mine: EntryValues, server: EntryValues?, currency: CurrencyCode): List<Triple<String, String, String>> {
    val dash = "—"
    if (mine.deleted) {
        return listOf(
            Triple(
                stringResource(R.string.outbox_compare_entry),
                stringResource(if (server?.deleted == true) R.string.outbox_compare_deleted else R.string.outbox_compare_present),
                stringResource(R.string.outbox_compare_deleted)
            )
        )
    }
    return buildList {
        mine.quantity?.let { add(Triple(stringResource(R.string.outbox_compare_quantity), server?.quantity?.toString() ?: dash, "$it")) }
        add(
            Triple(
                stringResource(R.string.outbox_compare_price),
                fmtMoneyOrDash(server?.unitPrice, currency),
                fmtMoneyOrDash(mine.unitPrice, currency)
            )
        )
        mine.condition?.let { add(Triple(stringResource(R.string.common_condition), conditionText(server?.condition), conditionText(it))) }
        mine.blNumber?.let { add(Triple(stringResource(R.string.outbox_compare_bl), server?.blNumber ?: dash, it)) }
    }
}

@Composable
private fun conditionText(c: Condition?): String = when (c) {
    Condition.NEW -> stringResource(R.string.condition_new)
    Condition.USED -> stringResource(R.string.condition_used)
    null -> "—"
}
