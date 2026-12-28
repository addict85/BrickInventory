package ch.brickinventoryapp.account.ui.screens

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.heightIn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.DeleteForever
import androidx.compose.material.icons.outlined.Extension
import androidx.compose.material.icons.outlined.Person
import androidx.compose.material.icons.outlined.ViewInAr
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import ch.brickinventoryapp.account.ui.TrashUiState
import ch.brickinventoryapp.account.ui.viewmodel.TrashViewModel
import ch.brickinventoryapp.model.domain.ItemKind
import ch.brickinventoryapp.model.domain.TrashItemView
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.ErrorMessage
import ch.brickinventoryapp.ui.components.Prompt
import ch.brickinventoryapp.ui.components.Section
import ch.brickinventoryapp.ui.components.Subpage
import ch.brickinventoryapp.ui.components.colorTranslator
import ch.brickinventoryapp.ui.util.fmtDay
import ch.brickinventoryapp.uistate.Load
import ch.brickinventoryapp.uistate.errorMessage

/** The trash: what the delete questions promise („kommt für 30 Tage in den Papierkorb“) is found here. */
@Composable
internal fun TrashRoute(vm: TrashViewModel, snackbarHostState: SnackbarHostState, onBack: () -> Unit) {
    val state by vm.state.collectAsStateWithLifecycle()
    TrashPage(state, vm::restore, snackbarHostState, onBack, onDelete = vm::deleteFinally, onEmpty = vm::empty)
    // Deleting for good and emptying are irreversible: once the server asks, they take a fresh proof.
    StepUpRoute(vm.stepUp.collectAsStateWithLifecycle().value, vm)
}

/** The page without its ViewModel, for the previews. */
@Composable
internal fun TrashPage(
    state: TrashUiState,
    onRestore: (Int) -> Unit,
    snackbarHostState: SnackbarHostState,
    onBack: () -> Unit,
    onDelete: (Int) -> Unit = {},
    onEmpty: () -> Unit = {},
) = Subpage(stringResource(R.string.trash_title), snackbarHostState, onBack) {
    TrashCard(state, onRestore, onDelete, onEmpty)
}

@Composable
internal fun TrashCard(
    state: TrashUiState,
    onRestore: (Int) -> Unit,
    onDelete: (Int) -> Unit = {},
    onEmpty: () -> Unit = {},
) {
    // Saved by id, not by entry: after a rotation the question still names the same row.
    var deleteAsks by rememberSaveable { mutableStateOf<Int?>(null) }
    var emptyAsks by rememberSaveable { mutableStateOf(false) }
    state.entries.firstOrNull { it.id == deleteAsks }?.let { entry ->
        Prompt(
            title = stringResource(R.string.trash_delete_final_question),
            text = stringResource(R.string.trash_delete_final_text, entryName(entry, colorTranslator())),
            confirm = stringResource(R.string.trash_delete_final),
            onConfirm = {
                deleteAsks = null
                onDelete(entry.id)
            },
            onCancel = { deleteAsks = null },
            symbol = Icons.Outlined.DeleteForever,
        )
    }
    if (emptyAsks) {
        Prompt(
            title = stringResource(R.string.trash_clear_question),
            text = stringResource(R.string.trash_clear_confirm),
            confirm = stringResource(R.string.trash_clear),
            onConfirm = {
                emptyAsks = false
                onEmpty()
            },
            onCancel = { emptyAsks = false },
            symbol = Icons.Outlined.DeleteForever,
        )
    }
    Text(
        stringResource(R.string.trash_hint),
        style = MaterialTheme.typography.bodyMedium,
        color = MaterialTheme.colorScheme.onSurfaceVariant
    )
    if (state.fetch is Load.Loading) LinearProgressIndicator(Modifier.heightIn(min = 4.dp))
    state.fetch.errorMessage?.let { ErrorMessage(it) }
    if (state.fetch !is Load.Data) return
    Section(title = null, innerGap = false) {
        if (state.entries.isEmpty()) {
            ListItem(colors = ListItemDefaults.colors(containerColor = Color.Transparent)) {
                Text(stringResource(R.string.trash_empty))
            }
        }
        state.entries.forEachIndexed { i, entry ->
            if (i > 0) HorizontalDivider()
            TrashRow(entry, waiting = state.busy, onRestore = { onRestore(entry.id) }, onDelete = { deleteAsks = entry.id })
        }
    }
    if (state.entries.isNotEmpty()) {
        OutlinedButton(
            onClick = { emptyAsks = true },
            enabled = !state.busy,
            modifier = Modifier.heightIn(min = 48.dp),
            colors = ButtonDefaults.outlinedButtonColors(contentColor = MaterialTheme.colorScheme.error)
        ) {
            Text(stringResource(R.string.trash_clear))
        }
    }
}

/** The colour comes apart from the name (in English) and is shown in the app's language, as on the web. */
private fun entryName(entry: TrashItemView, color: (String) -> String) =
    listOfNotNull(entry.number, entry.label, entry.colorName?.let(color)).joinToString(" · ")

/** Number and name, quantity and deadline; the button names what comes back, as on the web. */
@Composable
private fun TrashRow(entry: TrashItemView, waiting: Boolean, onRestore: () -> Unit, onDelete: () -> Unit) {
    val quantity = stringResource(R.string.trash_quantity, entry.count)
    val name = entryName(entry, colorTranslator())
    val what = "$name · $quantity"
    val restoreWhat = stringResource(R.string.trash_restore_was, what)
    val deleteWhat = stringResource(R.string.trash_delete_final_was, what)
    ListItem(
        leadingContent = { Icon(kindIcon(entry.kind), null, tint = MaterialTheme.colorScheme.onSurfaceVariant) },
        // The actions under the text, not beside it: two buttons on the right left the name
        // a column a few letters wide.
        supportingContent = {
            Column {
                Text(
                    listOfNotNull(quantity, fmtDay(entry.purgeAt)?.let { stringResource(R.string.trash_until, it) })
                        .joinToString(" · ")
                )
                Row {
                    TextButton(
                        onClick = onRestore,
                        enabled = !waiting,
                        modifier = Modifier.heightIn(min = 48.dp).semantics { contentDescription = restoreWhat }
                    ) {
                        Text(stringResource(R.string.trash_restore))
                    }
                    TextButton(
                        onClick = onDelete,
                        enabled = !waiting,
                        colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.error),
                        modifier = Modifier.heightIn(min = 48.dp).semantics { contentDescription = deleteWhat }
                    ) {
                        Text(stringResource(R.string.trash_delete_final))
                    }
                }
            }
        },
        colors = ListItemDefaults.colors(containerColor = Color.Transparent),
    ) { Text(name) }
}

private fun kindIcon(kind: ItemKind?) = when (kind) {
    ItemKind.SET -> Icons.Outlined.ViewInAr
    ItemKind.PART -> Icons.Outlined.Extension
    ItemKind.FIG -> Icons.Outlined.Person
    null -> Icons.Outlined.Delete
}
