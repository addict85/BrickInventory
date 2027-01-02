package ch.brickinventoryapp.collection.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.res.stringResource
import ch.brickinventoryapp.model.domain.CatalogSetView
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.EntryRequest
import ch.brickinventoryapp.model.domain.MemberView
import ch.brickinventoryapp.model.domain.WantedItemView
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.AddDialog
import ch.brickinventoryapp.ui.components.rememberFormChecks
import ch.brickinventoryapp.ui.theme.Shapes
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.ui.util.NumericInput
import ch.brickinventoryapp.uiinventory.ui.ConditionRow
import ch.brickinventoryapp.uiinventory.ui.OwnerPicker
import ch.brickinventoryapp.uiinventory.ui.StorageLocationEntry

/**
 * Quantity, purchase price and condition before taking over — no default is reliably right for a set just
 * bought. The same fields in the same order as in the catalog dialog. The condition is pre-filled with the
 * watchlist item's; which watchlist item is fulfilled is decided by the server.
 */
@Composable
internal fun AdoptionDialog(
    wantedItem: WantedItemView,
    /** Stock of storage locations — empty means: there are none yet, then it's typed in. */
    storageLocations: List<String> = emptyList(),
    /** The preselected storage location (star in settings). Empty means: no default. */
    locationDefault: String = "",
    onDismiss: () -> Unit,
    onAdopt: (Int, String, Condition, String?) -> Unit,
) {
    var count   by rememberSaveable { mutableStateOf("1") }
    var price    by rememberSaveable { mutableStateOf("") }
    var condition  by rememberSaveable { mutableStateOf(wantedItem.condition) }
    // Key is the default — the same reasoning as in the catalog dialog.
    var storageLocation by rememberSaveable(locationDefault) { mutableStateOf(locationDefault) }

    AddDialog(
        title = stringResource(R.string.wanted_take),
        confirm = stringResource(R.string.wanted_take),
        onConfirm = {
            onAdopt(
                count.toIntOrNull() ?: 1,
                price,
                condition,
                storageLocation.trim().takeIf { it.isNotEmpty() }
            )
        },
        onCancel = onDismiss,
        changed = count != "1" || price.isNotEmpty() || condition != wantedItem.condition || storageLocation != locationDefault,
    ) {
        Text(wantedItem.name ?: wantedItem.setNumber, style = MaterialTheme.typography.bodyMedium)
        Row(horizontalArrangement = Arrangement.spacedBy(Spacing.small)) {
            // NumericInput instead of its own filtering: the rule for what counts as a number (exactly one
            // separator) lives once in util/NumericInput.kt.
            OutlinedTextField(
                shape = Shapes.field,
                value = count,
                onValueChange = { count = NumericInput.quantity(it) },
                label = { Text(stringResource(R.string.common_quantity)) },
                singleLine = true,
                keyboardOptions = NumericInput.integerKeyboard(),
                modifier = Modifier.weight(1f),
            )
            OutlinedTextField(
                shape = Shapes.field,
                value = price,
                onValueChange = { price = NumericInput.price(it) },
                label = { Text(stringResource(R.string.gallery_purchase_price)) },
                singleLine = true,
                keyboardOptions = NumericInput.priceKeyboard(),
                modifier = Modifier.weight(1f),
            )
        }
        // Labeled "Condition": two chips with no heading didn't say what they ask about.
        ConditionRow(condition, { condition = it })
        // Storage location as with every other entry.
        StorageLocationEntry(storageLocation, storageLocations, { storageLocation = it })
    }
}

/**
 * The entry form as a dialog (a card would cost room on every screen). The cursor goes into the number field
 * after a short pause, because the field is not laid out on the first pass.
 */
@Composable
internal fun WantedItemAddDialog(
    householdMembers: List<MemberView>,
    defaultCondition: Condition,
    onDismiss: () -> Unit,
    onCreate: (String, Condition, Int?) -> Unit,
    /** Catalog sets by number or name: the same field and list as in AddSetDialog, as on the web. */
    suggest: suspend (String) -> List<CatalogSetView>,
    /** An item that came back, or the number a scan read: the fields start with it. */
    start: EntryRequest? = null,
    /** Why the dialog opened by itself. */
    problem: String? = null,
) {
    var number  by rememberSaveable { mutableStateOf(start?.setNumber.orEmpty()) }
    var condition by rememberSaveable { mutableStateOf(start?.condition ?: defaultCondition) }
    // Only the choice is kept, so it outlasts a rotation; without one it is one's own account,
    // which may arrive later than the dialog.
    var ownerChoice by rememberSaveable { mutableStateOf(start?.owner) }
    val owner = ownerChoice ?: householdMembers.firstOrNull { it.isSelf }?.id

    // "Add to watchlist" stays tappable and then marks the field: gray with no
    // reason left you guessing why nothing happened.
    val checks = rememberFormChecks()
    val numberField = setNumberField(checks, number, byName = true)
    val numberFocus = remember { FocusRequester() }
    LaunchedEffect(Unit) {
        kotlinx.coroutines.delay(120)
        try { numberFocus.requestFocus() } catch (_: Exception) { /* dialog already closed */ }
    }

    AddDialog(
        title = stringResource(R.string.wanted_add_title),
        confirm = stringResource(R.string.wanted_add_submit),
        // Only send if there was a choice at all — otherwise the
        // server writes to one's own account. A bare name is no set number:
        // it waits for a picked suggestion, as in AddSetDialog.
        onConfirm = {
            if (checks.submit() && numberError(number, byName = true) == null) {
                onCreate(number, condition, if (householdMembers.size > 1) owner else null)
            }
        },
        onCancel = onDismiss,
        // A number the scan put there is no work of the user's: leaving it does not ask.
        changed = number.isNotBlank() && number != start?.takeIf { it.condition == null }?.setNumber || condition != defaultCondition,
        problem = problem,
    ) {
        SetNumberField(number, { number = it }, numberField, byName = true, onScan = null, focus = numberFocus)
        SetSuggestions(number, suggest) { picked -> number = picked }
        // Labeled "Condition": two chips with no heading didn't say what they ask about.
        ConditionRow(condition, { condition = it })
        // The same picker as when entering a set. On a
        // single account it hides itself (members.size < 2).
        OwnerPicker(householdMembers, owner, { ownerChoice = it })
    }
}
