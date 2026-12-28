package ch.brickinventoryapp.account.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import ch.brickinventoryapp.account.ui.viewmodel.SettingsActions
import ch.brickinventoryapp.model.domain.LocationEntryView
import ch.brickinventoryapp.model.domain.LocationView
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.ui.StorageUiState
import ch.brickinventoryapp.ui.components.AddDialog
import ch.brickinventoryapp.ui.components.LengthCount
import ch.brickinventoryapp.ui.components.Section
import ch.brickinventoryapp.ui.components.WithTooltip
import ch.brickinventoryapp.ui.components.checked
import ch.brickinventoryapp.ui.components.errorBelow
import ch.brickinventoryapp.ui.components.lengthFull
import ch.brickinventoryapp.ui.components.rememberFormChecks
import ch.brickinventoryapp.ui.components.required
import ch.brickinventoryapp.ui.components.withFont
import ch.brickinventoryapp.ui.theme.Shapes
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.uiinventory.ui.STORAGE_LOCATION_MAX

/**
 * Manage one's own storage locations, per user.
 * Only one's own: renaming someone else's shelves by mistake would be easy — read wide, write narrow.
 */
@Composable
internal fun LocationsCard(storage: StorageUiState, actions: SettingsActions) {
    // Which dialog is open survives a rotation: whoever is renaming something right now
    // shouldn't stand in front of the list again afterward.
    var newValue by rememberSaveable { mutableStateOf(false) }
    var rename by rememberSaveable { mutableStateOf<Int?>(null) }

    Text(
        stringResource(R.string.storage_manage_hint),
        style = MaterialTheme.typography.bodyMedium,
        color = MaterialTheme.colorScheme.onSurfaceVariant
    )

    Section(title = null, innerGap = false) {
        if (storage.own.isEmpty()) {
            ListItem(colors = ListItemDefaults.colors(containerColor = Color.Transparent)) {
                Text(stringResource(R.string.storage_empty))
            }
        }
        storage.own.forEachIndexed { i, location ->
            if (i > 0) HorizontalDivider()
            LocationRow(
                location = location,
                isDefault = storage.default?.id == location.id,
                // Missing from a known occupancy means empty; an unknown one shows nothing.
                occupancy = storage.occupancy?.let { it[location.name] ?: LocationView(location.name) },
                onDefault = { actions.switchLocationDefault(location.id, it) },
                onRename = { rename = location.id },
                // No question first: the snackbar's "Rückgängig" is the safeguard, asking as well
                // made every delete two steps (the user's decision).
                onDelete = { actions.markLocationForDeletion(location) },
            )
        }
    }

    // Add in a subpage: full-width button as in account and household.
    // The floating button belongs to a tab's main object (sets, watchlist items).
    Button(onClick = { newValue = true }, modifier = Modifier.fillMaxWidth()) {
        Icon(Icons.Default.Add, null, Modifier.size(withFont(18.dp)))
        Spacer(Modifier.width(Spacing.small))
        Text(stringResource(R.string.storage_add_button))
    }

    if (newValue) {
        LocationNameDialog(
            title = stringResource(R.string.storage_new),
            start = "",
            confirm = stringResource(R.string.storage_add),
            onDone = { name ->
                newValue = false
                actions.createLocation(name)
            },
            onCancel = { newValue = false },
        )
    }
    storage.own.firstOrNull { it.id == rename }?.let { location ->
        // Renaming rewrites every assignment along with it — hence its own step with
        // "Save" instead of saving while typing.
        LocationNameDialog(
            title = stringResource(R.string.storage_rename_title),
            start = location.name,
            confirm = stringResource(R.string.settings_save),
            onDone = { name ->
                rename = null
                if (name != location.name) actions.renameLocation(location.id, name)
            },
            onCancel = { rename = null },
        )
    }
}

/**
 * A row: name, "Default" below it, star and menu on the right. The star is a
 * switch: TalkBack says "on/off" and names the location like the menu next to it; visibly
 * it differs in shape (filled/outlined), not only in color.
 */
@Composable
private fun LocationRow(
    location: LocationEntryView,
    isDefault: Boolean,
    occupancy: LocationView?,
    onDefault: (Boolean) -> Unit,
    onRename: () -> Unit,
    onDelete: () -> Unit,
) {
    var menu by rememberSaveable { mutableStateOf(false) }
    ListItem(
        supportingContent = supporting(isDefault, occupancy),
        leadingContent = { Icon(Icons.Default.Inventory2, null, tint = MaterialTheme.colorScheme.onSurfaceVariant) },
        trailingContent = {
            Row {
                IconToggleButton(checked = isDefault, onCheckedChange = { onDefault(isDefault) }) {
                    Icon(
                        if (isDefault) Icons.Default.Star else Icons.Default.StarBorder,
                        stringResource(R.string.storage_default_cd, location.name),
                        tint = if (isDefault) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
                Box {
                    WithTooltip(stringResource(R.string.storage_menu_cd, location.name)) {
                        IconButton(onClick = { menu = true }) {
                            Icon(Icons.Default.MoreVert, stringResource(R.string.storage_menu_cd, location.name))
                        }
                    }
                    DropdownMenu(menu, { menu = false }) {
                        DropdownMenuItem(
                            text = { Text(stringResource(R.string.storage_rename)) },
                            leadingIcon = { Icon(Icons.Default.Edit, null) },
                            onClick = {
                                menu = false
                                onRename()
                            },
                        )
                        DropdownMenuItem(
                            text = { Text(stringResource(R.string.common_delete)) },
                            leadingIcon = { Icon(Icons.Default.Delete, null) },
                            onClick = {
                                menu = false
                                onDelete()
                            },
                        )
                    }
                }
            }
        },
        colors = ListItemDefaults.colors(containerColor = Color.Transparent),
    ) { Text(location.name, maxLines = 2, overflow = TextOverflow.Ellipsis) }
}

/**
 * „Vorgabe beim Erfassen“ and what lies there, as on the web: without it, deleting was a blind
 * action (the server refuses an occupied location only afterwards). Minifigures count on their own.
 */
private fun supporting(isDefault: Boolean, occupancy: LocationView?): (@Composable () -> Unit)? {
    if (!isDefault && occupancy == null) return null
    return {
        val used = occupancy?.let { o ->
            listOf(
                R.plurals.storage_used_sets to o.sets,
                R.plurals.storage_used_parts to o.parts,
                R.plurals.storage_used_minifigs to o.minifigs
            )
                .filter { it.second > 0 }
                .map { (text, n) -> pluralStringResource(text, n, n) }
                .ifEmpty { listOf(stringResource(R.string.storage_unused)) }
                .joinToString(", ")
        }
        Text(listOfNotNull(if (isDefault) stringResource(R.string.storage_default_label) else null, used).joinToString(" · "))
    }
}

/** Enter a storage location's name — the same form for new and renaming. */
@Composable
private fun LocationNameDialog(
    title: String,
    start: String,
    confirm: String,
    onDone: (String) -> Unit,
    onCancel: () -> Unit,
) {
    var name by rememberSaveable { mutableStateOf(start) }
    // Never locked for an empty name: the field says it and takes the focus (INVARIANTS.md, “Interaction”).
    val checks = rememberFormChecks()
    val nameField = checks.required(name.isBlank(), stringResource(R.string.storage_name_missing))
    AddDialog(
        title = title,
        confirm = confirm,
        onConfirm = { if (checks.submit()) onDone(name.trim()) },
        onCancel = onCancel,
        changed = name != start,
    ) {
        OutlinedTextField(
            shape = Shapes.field,
            value = name,
            onValueChange = { name = it.take(STORAGE_LOCATION_MAX) },
            label = { Text(stringResource(R.string.storage_name)) },
            supportingText = {
                val missing = errorBelow(nameField)
                if (missing != null) missing() else LengthCount(name.length, STORAGE_LOCATION_MAX)
            },
            isError = nameField.showsError || lengthFull(name.length, STORAGE_LOCATION_MAX),
            singleLine = true,
            modifier = Modifier.fillMaxWidth().checked(nameField),
        )
    }
}
