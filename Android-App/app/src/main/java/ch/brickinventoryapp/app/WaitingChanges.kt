package ch.brickinventoryapp.app

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.window.DialogProperties
import ch.brickinventoryapp.dataapi.stock.Baseline.WaitingChange
import ch.brickinventoryapp.model.util.fmtStatus
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.Prompt
import ch.brickinventoryapp.ui.components.WithTooltip
import ch.brickinventoryapp.ui.components.windowEdge
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.ui.theme.windowSurface
import ch.brickinventoryapp.ui.util.appNumberLocale
import ch.brickinventoryapp.ui.util.twentyFourHours

/** The outbox behind its bar: what waits, and [discard] for one change once confirmed. */
class WaitingList(val changes: List<WaitingChange>, val discard: (Long) -> Unit)

/**
 * „Wartende Änderungen“: each change with when it was saved, in sending order, and „Verwerfen“
 * behind one question — the same Prompt as every other step without a way back.
 */
@Composable
internal fun WaitingChangesDialog(list: WaitingList, onClose: () -> Unit) {
    var asked by rememberSaveable { mutableStateOf<Long?>(null) }
    // Everything went out or was discarded while the list stood open: nothing left to show.
    LaunchedEffect(list.changes.isEmpty()) { if (list.changes.isEmpty()) onClose() }
    val question = list.changes.firstOrNull { it.id == asked }
    if (question != null) {
        Prompt(
            title = stringResource(R.string.outbox_discard_title),
            text = stringResource(R.string.outbox_discard_text, waitingText(question)),
            confirm = stringResource(R.string.outbox_discard_confirm),
            onConfirm = { asked = null; list.discard(question.id) },
            onCancel = { asked = null },
            symbol = Icons.Default.Delete,
        )
        return
    }
    val title = stringResource(R.string.outbox_title)
    AlertDialog(
        onDismissRequest = onClose,
        properties = DialogProperties(usePlatformDefaultWidth = false),
        modifier = Modifier.windowEdge().semantics { paneTitle = title },
        containerColor = windowSurface(),
        title = { Text(title, Modifier.semantics { heading() }) },
        // A Column, not a LazyColumn: the dialog measures its text intrinsically, and the list is short.
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(Spacing.small)) {
                Text(stringResource(R.string.outbox_hint), style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant)
                list.changes.forEachIndexed { i, change ->
                    if (i > 0) HorizontalDivider()
                    WaitingRow(change) { asked = change.id }
                }
            }
        },
        confirmButton = { TextButton(onClick = onClose) { Text(stringResource(R.string.detail_close)) } },
    )
}

@Composable
private fun WaitingRow(change: WaitingChange, onDiscard: () -> Unit) {
    val what = waitingText(change)
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text(what, style = MaterialTheme.typography.bodyMedium)
            Text(stringResource(R.string.outbox_saved_at,
                fmtStatus(change.created, appNumberLocale(), twentyFour = twentyFourHours())),
                style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        val discard = stringResource(R.string.outbox_discard_for, what)
        WithTooltip(discard) {
            IconButton(onClick = onDiscard) { Icon(Icons.Default.Delete, discard, tint = MaterialTheme.colorScheme.error) }
        }
    }
}

/** What a waiting change does, in the words of the screens it came from. */
@Composable
internal fun waitingText(c: WaitingChange): String = when (c.what) {
    WaitingChange.Kind.SET_ADDED -> stringResource(R.string.outbox_set_added, c.target)
    WaitingChange.Kind.SET_QUANTITY -> stringResource(R.string.outbox_set_quantity, c.target,
        (c.amount ?: 0).let { if (it > 0) "+$it" else "−${-it}" })
    WaitingChange.Kind.WANTED_ADDED -> stringResource(R.string.outbox_wanted_added, c.target)
    WaitingChange.Kind.WANTED_REMOVED -> stringResource(R.string.outbox_wanted_removed, c.target)
    WaitingChange.Kind.PART_ADDED -> stringResource(R.string.outbox_part_added, c.target)
    WaitingChange.Kind.PART_CHANGED -> stringResource(R.string.outbox_part_changed, c.target)
    WaitingChange.Kind.PART_DELETED -> stringResource(R.string.outbox_part_deleted, c.target)
    WaitingChange.Kind.FIGURE_ADDED -> stringResource(R.string.outbox_figure_added, c.target)
    WaitingChange.Kind.FIGURE_CHANGED -> stringResource(R.string.outbox_figure_changed, c.target)
    WaitingChange.Kind.FIGURE_DELETED -> stringResource(R.string.outbox_figure_deleted, c.target)
}
