package ch.brickinventoryapp.uiinventory.outbox

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.FilledTonalButton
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
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.window.DialogProperties
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.EntryValues
import ch.brickinventoryapp.model.util.fmtStatus
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.Prompt
import ch.brickinventoryapp.ui.components.WithTooltip
import ch.brickinventoryapp.ui.components.windowEdge
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.ui.theme.windowSurface
import ch.brickinventoryapp.ui.util.appNumberLocale
import ch.brickinventoryapp.ui.util.fmtAmount
import ch.brickinventoryapp.ui.util.twentyFourHours

/** What a change in the outbox does, for its line in the list; the app maps the data layer's kinds onto it. */
public enum class ChangeKind {
    SET_ADDED, SET_QUANTITY, WANTED_ADDED, WANTED_REMOVED, PART_ADDED, PART_CHANGED, PART_DELETED,
    FIGURE_ADDED, FIGURE_CHANGED, FIGURE_DELETED,
}

/** A change still waiting for the server: [what] it does to [target], [amount] where it carries one, saved at [created] (ms). */
public class WaitingChange(
    public val id: Long,
    public val what: ChangeKind,
    public val target: String,
    public val created: Long,
    public val amount: Int? = null,
)

/**
 * A change the server did not take over: on a [conflict] the entry changed elsewhere ([server] its state now,
 * [mine] what this edit sets); otherwise a refusal with [message] another attempt may overcome, unless it is
 * [forbidden] (no permission, e.g. a read-only share): then only discarding helps. An [expired] change outlived
 * the server's idempotency key and may only go out again as a new edit.
 */
public class HeldChange(
    public val id: Long,
    public val what: ChangeKind,
    public val target: String,
    public val conflict: Boolean,
    public val mine: EntryValues,
    public val server: EntryValues? = null,
    public val message: String = "",
    public val forbidden: Boolean = false,
    public val expired: Boolean = false,
)

/**
 * The outbox behind its bar: what waits, and [discard] for one change once confirmed; what the server did
 * not take over ([held]) with [resend] („trotzdem übernehmen“, „erneut versuchen“) and [dropHeld].
 */
public class WaitingList(
    public val changes: List<WaitingChange>,
    public val held: List<HeldChange> = emptyList(),
    public val resend: (Long) -> Unit = {},
    public val dropHeld: (Long) -> Unit = {},
    public val discard: (Long) -> Unit,
)

/**
 * „Wartende Änderungen“: first what the server did not take over and waits for a decision, then each
 * waiting change with when it was saved, in sending order, and „Verwerfen“ behind one question — the same
 * Prompt as every other step without a way back.
 */
@Composable
public fun WaitingChangesDialog(list: WaitingList, onClose: () -> Unit) {
    var asked by rememberSaveable { mutableStateOf<Long?>(null) }
    var compared by rememberSaveable { mutableStateOf<Long?>(null) }
    // A held change exists only on this device: discarding it is as final as a waiting one.
    var askedHeld by rememberSaveable { mutableStateOf<Long?>(null) }
    // Everything went out, was discarded or decided while the list stood open: nothing left to show.
    val empty = list.changes.isEmpty() && list.held.isEmpty()
    LaunchedEffect(empty) { if (empty) onClose() }
    val question = list.changes.firstOrNull { it.id == asked }
    if (question != null) {
        Prompt(
            title = stringResource(R.string.outbox_discard_title),
            text = stringResource(R.string.outbox_discard_text, waitingText(question)),
            confirm = stringResource(R.string.outbox_discard_confirm),
            onConfirm = {
                asked = null
                list.discard(question.id)
            },
            onCancel = { asked = null },
            symbol = Icons.Default.Delete,
        )
        return
    }
    list.held.firstOrNull { it.id == askedHeld }?.let { h ->
        Prompt(
            title = stringResource(R.string.outbox_discard_title),
            text = stringResource(R.string.outbox_held_discard_text, waitingText(h.what, h.target, h.mine.quantity)),
            confirm = stringResource(R.string.outbox_discard_confirm),
            onConfirm = {
                askedHeld = null
                list.dropHeld(h.id)
            },
            onCancel = { askedHeld = null },
            symbol = Icons.Default.Delete,
        )
        return
    }
    list.held.firstOrNull { it.id == compared }?.let { h ->
        CompareDialog(
            h,
            onApply = {
                compared = null
                list.resend(h.id)
            },
            onDrop = {
                compared = null
                askedHeld = h.id
            },
            onClose = { compared = null }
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
                if (list.held.isNotEmpty()) HeldSection(list, onCompare = { compared = it }, onDrop = { askedHeld = it })
                if (list.changes.isNotEmpty()) {
                    if (list.held.isNotEmpty()) HorizontalDivider()
                    Text(
                        stringResource(R.string.outbox_hint),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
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
private fun HeldSection(list: WaitingList, onCompare: (Long) -> Unit, onDrop: (Long) -> Unit) {
    Text(
        stringResource(R.string.outbox_held_title),
        style = MaterialTheme.typography.titleSmall,
        modifier = Modifier.semantics { heading() }
    )
    Text(
        stringResource(R.string.outbox_held_hint),
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant
    )
    list.held.forEachIndexed { i, h ->
        if (i > 0) HorizontalDivider()
        HeldRow(h, onCompare = { onCompare(h.id) }, onRetry = { list.resend(h.id) }, onDrop = { onDrop(h.id) })
    }
}

/**
 * A conflict opens the comparison first: applying blind would overwrite what the other device did. A refusal for
 * lack of permission (a read-only share) does not change by sending again, so there discarding is the main action.
 */
@Composable
private fun HeldRow(h: HeldChange, onCompare: () -> Unit, onRetry: () -> Unit, onDrop: () -> Unit) {
    val what = waitingText(h.what, h.target, h.mine.quantity)
    val forbidden = !h.conflict && h.forbidden
    Column(Modifier.fillMaxWidth()) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(what, style = MaterialTheme.typography.bodyMedium)
                Text(
                    if (h.conflict) {
                        stringResource(R.string.outbox_held_conflict)
                    } else if (h.expired) {
                        stringResource(R.string.outbox_held_expired)
                    } else {
                        stringResource(
                            R.string.outbox_held_refused,
                            h.message.ifBlank { stringResource(R.string.offline_discarded_without_reason) }
                        )
                    },
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.error
                )
            }
            if (!forbidden) DiscardButton(stringResource(R.string.outbox_discard_for, what), onDrop)
        }
        when {
            h.conflict -> TextButton(onClick = onCompare) { Text(stringResource(R.string.outbox_server_state)) }
            forbidden -> {
                Text(
                    stringResource(R.string.outbox_held_forbidden),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
                FilledTonalButton(onClick = onDrop) { Text(stringResource(R.string.outbox_discard_confirm)) }
            }
            // Past the key's life only a new edit may go out: the label says so, the action is the same requeue.
            else -> TextButton(onClick = onRetry) {
                Text(stringResource(if (h.expired) R.string.outbox_send_as_new else R.string.outbox_retry))
            }
        }
    }
}

/**
 * The bin beside an entry, in the neutral icon colour: three red bins read like an alarm, and discarding
 * asks once more anyway (Prompt).
 */
@Composable
private fun DiscardButton(name: String, onClick: () -> Unit) {
    WithTooltip(name) {
        IconButton(onClick = onClick) { Icon(Icons.Default.Delete, name, tint = MaterialTheme.colorScheme.onSurfaceVariant) }
    }
}

/** Server and own values side by side, only for the fields the edit sets. */
@Composable
private fun CompareDialog(h: HeldChange, onApply: () -> Unit, onDrop: () -> Unit, onClose: () -> Unit) {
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
                for ((label, server, mine) in comparison(h.mine, h.server)) CompareLine(label, server, mine)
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
    Row(Modifier.fillMaxWidth().then(reading), horizontalArrangement = Arrangement.spacedBy(Spacing.small)) {
        Text(label, Modifier.weight(1f), style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.SemiBold)
        Text(server, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium, fontWeight = weight)
        Text(mine, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium, fontWeight = weight)
    }
}

/** (field, server, this device) for every field the own edit sets; a delete compares the entry itself. */
@Composable
private fun comparison(mine: EntryValues, server: EntryValues?): List<Triple<String, String, String>> {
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
                server?.unitPrice?.let { fmtAmount(it) } ?: dash,
                mine.unitPrice?.let { fmtAmount(it) } ?: dash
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

@Composable
private fun WaitingRow(change: WaitingChange, onDiscard: () -> Unit) {
    val what = waitingText(change)
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text(what, style = MaterialTheme.typography.bodyMedium)
            Text(
                stringResource(
                    R.string.outbox_saved_at,
                    fmtStatus(change.created, appNumberLocale(), twentyFour = twentyFourHours())
                ),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }
        DiscardButton(stringResource(R.string.outbox_discard_for, what), onDiscard)
    }
}

/** What a waiting change does, in the words of the screens it came from. */
@Composable
private fun waitingText(c: WaitingChange): String = waitingText(c.what, c.target, c.amount)

@Composable
private fun waitingText(what: ChangeKind, target: String, amount: Int?): String = when (what) {
    ChangeKind.SET_ADDED -> stringResource(R.string.outbox_set_added, target)
    ChangeKind.SET_QUANTITY -> stringResource(
        R.string.outbox_set_quantity,
        target,
        (amount ?: 0).let { if (it > 0) "+$it" else "−${-it}" }
    )
    ChangeKind.WANTED_ADDED -> stringResource(R.string.outbox_wanted_added, target)
    ChangeKind.WANTED_REMOVED -> stringResource(R.string.outbox_wanted_removed, target)
    ChangeKind.PART_ADDED -> stringResource(R.string.outbox_part_added, target)
    ChangeKind.PART_CHANGED -> stringResource(R.string.outbox_part_changed, target)
    ChangeKind.PART_DELETED -> stringResource(R.string.outbox_part_deleted, target)
    ChangeKind.FIGURE_ADDED -> stringResource(R.string.outbox_figure_added, target)
    ChangeKind.FIGURE_CHANGED -> stringResource(R.string.outbox_figure_changed, target)
    ChangeKind.FIGURE_DELETED -> stringResource(R.string.outbox_figure_deleted, target)
}
