package ch.brickinventoryapp.uiinventory.ui

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExposedDropdownMenu
import androidx.compose.material3.ExposedDropdownMenuAnchorType
import androidx.compose.material3.ExposedDropdownMenuBox
import androidx.compose.material3.ExposedDropdownMenuDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.LengthCount
import ch.brickinventoryapp.ui.components.lengthFull
import ch.brickinventoryapp.ui.theme.Shapes

/**
 * The storage-location field: choose or type a new one, in one control — an
 * ExposedDropdownMenuBox opens like a dropdown and still accepts
 * typed input, the counterpart to the web app's `datalist`.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
public fun LocationField(
    value: String,
    stock: List<String>,
    onValue: (String) -> Unit,
    modifier: Modifier = Modifier,
    /**
     * What sits in the empty field. In the detail views „Kein Lagerort“ — an example
     * like „z. B. Kiste 3“ in the choice frame read there like a set location; the
     * example only appears during capture (StorageLocationEntry).
     */
    placeholder: String = stringResource(R.string.detail_storage_none),
    /** Label in the field; with it, the example sits as help text below it instead of as a placeholder. */
    label: String? = null,
) {
    // The key is the value from outside: if a different one arrives (a different set, or
    // the normalized value after saving), the field should show it
    // instead of keeping the old text.
    var text by rememberSaveable(value) { mutableStateOf(value) }
    // rememberSaveable, not remember: whoever rotates the phone while choosing a
    // location should still see the list open. That it only
    // appears when there are matching locations makes this harmless.
    var open by rememberSaveable { mutableStateOf(false) }
    // What's available to choose while typing: only the matching ones. With
    // thirty shelves, an unfiltered list is no longer a help.
    val matching = stock.filter { it.contains(text.trim(), ignoreCase = true) }

    ExposedDropdownMenuBox(
        expanded = open && matching.isNotEmpty(),
        onExpandedChange = { open = it },
        modifier = modifier,
    ) {
        OutlinedTextField(
            shape = Shapes.field,
            value = text,
            // Cut at the limit rather than dropping the whole input (a pasted name vanished); the count shows it.
            onValueChange = {
                val kept = it.take(STORAGE_LOCATION_MAX)
                text = kept
                open = true
                onValue(kept)
            },
            singleLine = true,
            label = label?.let { { Text(it) } },
            placeholder = if (label == null) {
                // Field text like any input field: smaller than the label next to it,
                // „Kein Lagerort“ looked like a footnote.
                { Text(placeholder, maxLines = 1, overflow = TextOverflow.Ellipsis) }
            } else {
                null
            },
            // The count only near the limit: in the detail the field stands in a tight row.
            supportingText = when {
                text.length >= STORAGE_LOCATION_MAX - COUNT_FROM_REST -> { { LengthCount(text.length, STORAGE_LOCATION_MAX) } }
                label != null -> { { Text(placeholder) } }
                else -> null
            },
            isError = lengthFull(text.length, STORAGE_LOCATION_MAX),
            trailingIcon = {
                ExposedDropdownMenuDefaults.TrailingIcon(expanded = open)
            },
            // As wide as the caller dictates: without a width the field stuck at Materials'
            // 280 dp — narrower than the others in the dialog, half as wide in the detail.
            modifier = Modifier.menuAnchor(
                ExposedDropdownMenuAnchorType.PrimaryEditable,
                true
            )
                .fillMaxWidth(),
        )
        ExposedDropdownMenu(
            expanded = open && matching.isNotEmpty(),
            onDismissRequest = { open = false },
        ) {
            for (location in matching) {
                DropdownMenuItem(
                    text = { Text(location, style = MaterialTheme.typography.labelLarge) },
                    onClick = {
                        text = location
                    open = false
                    onValue(location)
                    },
                )
            }
        }
    }
}

/**
 * The same field in the capture dialog: label in the field and full width like the fields above it, so the
 * storage location can be set already during capture — in gallery, barcode, catalog, wishlist and for manual
 * parts and figures. In the detail views the field sits narrow next to its label.
 */
@Composable
public fun StorageLocationEntry(
    value: String,
    stock: List<String>,
    onValue: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    // A hint for every capture, with and without stock: two different strings for the same field
    // would make the dialogs look different.
    LocationField(
        value = value,
        stock = stock,
        onValue = onValue,
                 modifier = modifier.fillMaxWidth(),
        placeholder = stringResource(R.string.detail_storage_ph),
                 label = stringResource(R.string.detail_storage)
    )
}

/** The server's limit for a storage location's name (as in the web app). */
public const val STORAGE_LOCATION_MAX: Int = 60

/** From how many characters before the limit the field shows its count. */
private const val COUNT_FROM_REST = 10
