package ch.brickinventoryapp.account.ui.screens

import androidx.compose.foundation.layout.heightIn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Extension
import androidx.compose.material.icons.outlined.Person
import androidx.compose.material.icons.outlined.ViewInAr
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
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
import ch.brickinventoryapp.ui.components.ErrorRow
import ch.brickinventoryapp.ui.components.Section
import ch.brickinventoryapp.ui.components.Subpage
import ch.brickinventoryapp.ui.util.fmtTag
import ch.brickinventoryapp.uistate.Load
import ch.brickinventoryapp.uistate.errorMessage

/** The trash: what the delete questions promise („kommt für 30 Tage in den Papierkorb“) is found here. */
@Composable
internal fun TrashRoute(vm: TrashViewModel, snackbarHostState: SnackbarHostState, onBack: () -> Unit) {
    val state by vm.state.collectAsStateWithLifecycle()
    TrashPage(state, vm::restore, snackbarHostState, onBack)
}

/** The page without its ViewModel, for the previews. */
@Composable
internal fun TrashPage(state: TrashUiState, onRestore: (Int) -> Unit, snackbarHostState: SnackbarHostState, onBack: () -> Unit) =
    Subpage(stringResource(R.string.trash_title), snackbarHostState, onBack) {
        TrashCard(state, onRestore)
    }

// The headline-first ListItem is deprecated since Material3 1.5; its successor lays rows out
// with other paddings and alignment (photos differ). Moving is a design step of its own.
@Suppress("DEPRECATION")
@Composable
internal fun TrashCard(state: TrashUiState, onRestore: (Int) -> Unit) {
    Text(stringResource(R.string.trash_hint), style = MaterialTheme.typography.bodyMedium,
        color = MaterialTheme.colorScheme.onSurfaceVariant)
    if (state.fetch is Load.Loads) LinearProgressIndicator(Modifier.heightIn(min = 4.dp))
    state.fetch.errorMessage?.let { ErrorRow(it) }
    if (state.fetch !is Load.Data) return
    Section(title = null, innerGap = false) {
        if (state.entries.isEmpty()) ListItem(headlineContent = { Text(stringResource(R.string.trash_empty)) },
            colors = ListItemDefaults.colors(containerColor = Color.Transparent))
        state.entries.forEachIndexed { i, entry ->
            if (i > 0) HorizontalDivider()
            TrashRow(entry, waiting = state.restoring != null) { onRestore(entry.id) }
        }
    }
}

/** Number and name, quantity and deadline; the button names what comes back, as on the web. */
@Suppress("DEPRECATION")
@Composable
private fun TrashRow(entry: TrashItemView, waiting: Boolean, onRestore: () -> Unit) {
    val quantity = stringResource(R.string.trash_quantity, entry.count)
    val what = listOfNotNull(entry.number, entry.label, quantity).joinToString(" · ")
    val restoreWhat = stringResource(R.string.trash_restore_was, what)
    ListItem(
        leadingContent = { Icon(kindIcon(entry.kind), null, tint = MaterialTheme.colorScheme.onSurfaceVariant) },
        headlineContent = { Text(listOfNotNull(entry.number, entry.label).joinToString(" · ")) },
        supportingContent = {
            Text(listOfNotNull(quantity, fmtTag(entry.purgeAt)?.let { stringResource(R.string.trash_until, it) })
                .joinToString(" · "))
        },
        trailingContent = {
            TextButton(onClick = onRestore, enabled = !waiting,
                modifier = Modifier.heightIn(min = 48.dp).semantics { contentDescription = restoreWhat }) {
                Text(stringResource(R.string.trash_restore))
            }
        },
        colors = ListItemDefaults.colors(containerColor = Color.Transparent),
    )
}

private fun kindIcon(kind: ItemKind?) = when (kind) {
    ItemKind.SET -> Icons.Outlined.ViewInAr
    ItemKind.PART -> Icons.Outlined.Extension
    ItemKind.FIG -> Icons.Outlined.Person
    null -> Icons.Outlined.Delete
}
