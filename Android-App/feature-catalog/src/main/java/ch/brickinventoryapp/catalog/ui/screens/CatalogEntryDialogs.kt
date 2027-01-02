package ch.brickinventoryapp.catalog.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import ch.brickinventoryapp.model.domain.AlertDirection
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.EntryRequest
import ch.brickinventoryapp.model.domain.MemberView
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.AddDialog
import ch.brickinventoryapp.ui.components.announce
import ch.brickinventoryapp.ui.theme.Shapes
import ch.brickinventoryapp.ui.util.NumericInput
import ch.brickinventoryapp.uiinventory.ui.AlertDirectionChoice
import ch.brickinventoryapp.uiinventory.ui.ConditionRow
import ch.brickinventoryapp.uiinventory.ui.OwnerPicker
import ch.brickinventoryapp.uiinventory.ui.StorageLocationEntry
import ch.brickinventoryapp.uiinventory.ui.entryInvalid

// The two entry dialogs of the catalog detail (add to the collection, put on the wanted list).
// Apart from the screen, which only decides when one is open.

/** Ask quantity/price/condition — like AddSetDialog, but without a set-number field. */
@Composable
internal fun CatalogAddDialog(
    setName: String,
    defaultCondition: Condition,
    householdMembers: List<MemberView>,
    /** Stock of storage locations — empty means: there are none yet, then it's typed in. */
    storageLocations: List<String>,
    /** The preselected storage location (star in settings). Empty means: no default. */
    locationDefault: String = "",
    onDismiss: () -> Unit,
    /** Without a set number: the detail the dialog belongs to sets it. */
    onAdd: (EntryRequest) -> Unit
) {
    var quantity      by rememberSaveable { mutableStateOf("1") }
    var purchasePrice by rememberSaveable { mutableStateOf("") }
    var condition     by rememberSaveable { mutableStateOf(defaultCondition) }
    // Key is the default: it comes over the network and can arrive after
    // opening. An own input stays as is, because the default
    // doesn't change after that.
    var storageLocation      by rememberSaveable(locationDefault) { mutableStateOf(locationDefault) }
    // Pre-filled with one's own account, exactly as in the gallery dialog.
    val own = householdMembers.firstOrNull { it.isSelf }?.id
    // Only the choice is kept: it outlasts a rotation, and one's own account may arrive later than the dialog.
    var ownerChoice by rememberSaveable { mutableStateOf<Int?>(null) }
    val owner = ownerChoice ?: own

    // The shared frame (AddDialog): title as heading and window name, scrollable
    // and full-screen at large font sizes; both were missing before.
    AddDialog(
        title = stringResource(R.string.catalog_add_to_gallery),
        confirm = stringResource(R.string.catalog_add_confirm),
        onConfirm = {
            onAdd(
                EntryRequest(
                    setNumber = "",
                    quantity = quantity.toIntOrNull() ?: 1,
                    purchasePrice = NumericInput.readMoney(purchasePrice),
                    condition = condition,
                    // Without a household, send nothing at all — the server then stays
                    // on one's own account (same rule as in the gallery dialog).
                    owner = if (householdMembers.size > 1) owner else null,
                    storageLocation = storageLocation.trim().takeIf { it.isNotEmpty() },
                )
            )
        },
        onCancel = onDismiss,
        confirmEnabled = !entryInvalid(quantity, purchasePrice),
        changed = quantity != "1" || purchasePrice.isNotEmpty() || condition != defaultCondition ||
            storageLocation != locationDefault || owner != own,
    ) {
        Text(setName, fontWeight = FontWeight.SemiBold)
        // Hides itself with fewer than two members.
        OwnerPicker(householdMembers, owner, { ownerChoice = it })
        // Quantity and price as in the gallery's entry dialog: filtered and with the matching keyboard.
        OutlinedTextField(
            shape = Shapes.field,
            value = quantity,
            onValueChange = { quantity = NumericInput.quantity(it) },
            label = { Text(stringResource(R.string.common_quantity)) },
            isError = NumericInput.quantityInvalid(quantity),
            supportingText = {
                if (NumericInput.quantityInvalid(quantity)) Text(stringResource(R.string.record_quantity_invalid), Modifier.announce())
            },
            singleLine = true, modifier = Modifier.fillMaxWidth(),
            keyboardOptions = NumericInput.integerKeyboard()
        )
        OutlinedTextField(
            shape = Shapes.field,
            value = purchasePrice,
            onValueChange = { purchasePrice = NumericInput.price(it) },
            label = { Text(stringResource(R.string.gallery_purchase_price)) },
            isError = NumericInput.priceInvalid(purchasePrice),
            supportingText = {
                if (NumericInput.priceInvalid(
                        purchasePrice
                    )
                ) {
                    Text(stringResource(R.string.record_price_invalid, *NumericInput.amountExamples()), Modifier.announce())
                }
            },
            singleLine = true, modifier = Modifier.fillMaxWidth(),
            keyboardOptions = NumericInput.priceKeyboard()
        )
        ConditionRow(condition = condition, onConditionChange = { condition = it })
        StorageLocationEntry(storageLocation, storageLocations, { storageLocation = it })
    }
}

/**
 * Condition and price alert for a watchlist item. No quantity and no purchase price: a watchlist item has
 * neither, those are only asked when taking it over. The alert is optional and sits under its own heading —
 * whoever just wants to watchlist it leaves the field empty.
 */
@Composable
internal fun WantedItemDialog(
    setName: String,
    defaultCondition: Condition,
    /** Household accounts — without sub-accounts, the picker hides itself. */
    householdMembers: List<MemberView>,
    onDismiss: () -> Unit,
    onWish: (Condition, AlertDirection, String, Int?) -> Unit,
) {
    var condition  by rememberSaveable { mutableStateOf(defaultCondition) }
    var direction by rememberSaveable { mutableStateOf(AlertDirection.BELOW) }
    var threshold by rememberSaveable { mutableStateOf("") }
    // Pre-filled with one's own account, exactly as in the entry dialog next to it.
    var accountChoice by rememberSaveable { mutableStateOf<Int?>(null) }
    val account = accountChoice ?: householdMembers.firstOrNull { it.isSelf }?.id

    // The same frame as "Watchlist set" in the watchlist and every entry.
    AddDialog(
        title = stringResource(R.string.wanted_add_submit),
        confirm = stringResource(R.string.wanted_add_submit),
        onConfirm = {
            onWish(
                condition,
                direction,
                threshold,
                // Without a household, send nothing at all — then the server stays
                // on one's own account (same rule as in the entry dialog).
                if (householdMembers.size > 1) account else null
            )
        },
        onCancel = onDismiss,
        changed = threshold.isNotEmpty() || condition != defaultCondition || direction != AlertDirection.BELOW,
    ) {
        Text(setName, style = MaterialTheme.typography.bodyMedium)
        // Target account as when entering; hides itself with fewer than
        // two members.
        OwnerPicker(householdMembers, account, { accountChoice = it })
        ConditionRow(condition = condition, onConditionChange = { condition = it })
        HorizontalDivider()
        Text(
            stringResource(R.string.detail_alert),
            style = MaterialTheme.typography.labelLarge
        )
        AlertDirectionChoice(
            chosen = direction,
            onChoice = { direction = it },
        )
        // A threshold is a price — the same input rule and
        // the same keyboard as everywhere (util/NumericInput.kt).
        OutlinedTextField(
            shape = Shapes.field,
            value = threshold,
            onValueChange = { threshold = NumericInput.price(it) },
            label = { Text(stringResource(R.string.wanted_threshold)) },
            singleLine = true,
            keyboardOptions = NumericInput.priceKeyboard(),
            modifier = Modifier.fillMaxWidth(),
        )
    }
}
