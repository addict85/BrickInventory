package ch.brickinventoryapp.collection.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.PurchaseView
import ch.brickinventoryapp.model.domain.asMoney
import ch.brickinventoryapp.model.util.calendarDay
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.WithTooltip
import ch.brickinventoryapp.ui.theme.Shapes
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.ui.util.NumericInput
import ch.brickinventoryapp.ui.util.fmtInput
import ch.brickinventoryapp.uiinventory.ui.ConditionToggle
import java.time.Instant
import java.time.ZoneOffset

// One purchase row of the management screen with its quantity, price, condition and date editors.
// Apart from the screen, which lists the rows and the totals.

@Composable
@OptIn(ExperimentalMaterial3Api::class)
internal fun AcquisitionManagementRow(
    acquisition: PurchaseView,
    onSave: (price: Money?, cond: Condition?, qty: Int?, date: String?) -> Unit,
    onDelete: () -> Unit
) {
    var qtyText   by remember(acquisition.id) { mutableStateOf(acquisition.quantity.toString()) }
    var priceText by remember(acquisition.id) {
        mutableStateOf(acquisition.effectivePrice?.let { fmtInput(it) } ?: "")
    }
    var condition by remember(acquisition.id) { mutableStateOf(acquisition.condition) }

    // Capture unsaved input: onFocusChanged for the normal case,
    // DisposableEffect for navigating back. lastSaved prevents a double save
    // and deletion just by tapping an empty field.
    var lastSavedPrice by remember(acquisition.id) {
        mutableStateOf(acquisition.effectivePrice?.let { fmtInput(it) } ?: "")
    }
    var lastSavedQty by remember(acquisition.id) { mutableStateOf(acquisition.quantity.toString()) }

    // Mirror the current input in a holder: onDispose runs AFTER the
    // last redraw, a directly captured priceText would be stale
    // there.
    val pending = remember(acquisition.id) { mutableStateOf(Pair("", "")) }
    pending.value = Pair(priceText, qtyText)

    /** Saves what has changed — and remembers the new state. */
    fun flushPending() {
        val (curPrice, curQty) = pending.value
        if (curPrice != lastSavedPrice) {
            lastSavedPrice = curPrice
            onSave(NumericInput.readAmount(curPrice).asMoney(), null, null, null)
        }
        if (curQty != lastSavedQty) {
            lastSavedQty = curQty
            onSave(null, null, curQty.toIntOrNull()?.coerceAtLeast(1), null)
        }
    }

    DisposableEffect(acquisition.id) { onDispose { flushPending() } }

    PurchaseDateEdit(acquisition, onSave)

    Column(Modifier.fillMaxWidth()) {
        // Deletes at once: the page's snackbar offers „Rückgängig“ (markPurchaseForDeletion).
        QuantityPriceRow(acquisition, qtyText, { qtyText = it }, priceText, { priceText = it }, ::flushPending, onDelete)
        // The condition below quantity and price, full width: in the row the
        // segmented button left the price barely any room on the phone.
        ConditionToggle(
            selected = condition,
            onSelect = { newCond ->
                condition = newCond
                onSave(null, newCond, null, null)
            },
            modifier = Modifier.padding(bottom = Spacing.small),
        )
    }
}

/** Quantity and price side by side, saved on losing focus or "Done"; the delete button at the end. */
@Composable
private fun QuantityPriceRow(
    acquisition: PurchaseView,
    qtyText: String,
    onQty: (String) -> Unit,
    priceText: String,
    onPrice: (String) -> Unit,
    flush: () -> Unit,
    onDelete: () -> Unit,
) {
    val focusManager = LocalFocusManager.current
    val estimatedText = stringResource(R.string.acq_price_estimated)
    Row(
        Modifier.fillMaxWidth().padding(bottom = Spacing.tiny),
        horizontalArrangement = Arrangement.spacedBy(Spacing.small),
        verticalAlignment = Alignment.CenterVertically
    ) {
        // Qty
        OutlinedTextField(
            value = qtyText,
            onValueChange = { onQty(NumericInput.quantity(it)) },
            label = { Text(stringResource(R.string.common_quantity)) },
            prefix = { Text(stringResource(R.string.common_times), fontWeight = FontWeight.Bold) },
            // onFocusChanged in addition to onDone: whoever changes the value and taps back without
            // pressing "Done" would lose the input. Only saved on losing focus
            // if the value has actually changed.
            modifier = Modifier
                .width(COUNT_WIDTH)
                .onFocusChanged { st -> if (!st.isFocused) flush() },
            singleLine = true,
            keyboardOptions = NumericInput.integerKeyboard(ImeAction.Done),
            keyboardActions = KeyboardActions(
                onDone = {
                    focusManager.clearFocus()
                    flush()
                }
            ),
            shape = Shapes.tag
        )

        // Price
        OutlinedTextField(
            value = priceText,
            onValueChange = { onPrice(NumericInput.price(it)) },
            // See the reasoning at the quantity field: without saving on
            // losing focus, every input would be lost where the user didn't
            // explicitly press "Done" on the keyboard.
            modifier = Modifier
                .weight(1f)
                .onFocusChanged { st -> if (!st.isFocused) flush() },
            singleLine = true,
            label = { Text(stringResource(R.string.detail_purchase_price)) },
            placeholder = { Text(stringResource(R.string.detail_price_placeholder), style = MaterialTheme.typography.bodySmall) },
            // A market price the server has filled in is not a paid
            // amount; the "≈" says so, until someone enters the real price.
            prefix = if (acquisition.priceEstimated && priceText.isNotEmpty()) {
                {
                    Text(
                        "≈",
                        modifier = Modifier.semantics {
                            contentDescription = estimatedText
                        }
                    )
                }
            } else {
                null
            },
            suffix = acquisition.currency?.let { w -> { Text(w.code, style = MaterialTheme.typography.bodySmall) } },
            keyboardOptions = NumericInput.priceKeyboard(),
            keyboardActions = KeyboardActions(
                onDone = {
                    focusManager.clearFocus()
                    flush()
                }
            ),
            shape = Shapes.tag
        )

        // Delete
        WithTooltip(stringResource(R.string.acq_delete_title)) {
            IconButton(onClick = onDelete) {
                Icon(
                    Icons.Default.Delete,
                    stringResource(R.string.acq_delete_title),
                    tint = MaterialTheme.colorScheme.error,
                    modifier = Modifier.size(20.dp)
                )
            }
        }
    }
}

/** The purchase date and its picker; the chosen day goes to the server as YYYY-MM-DD. */
@Composable
private fun PurchaseDateEdit(
    acquisition: PurchaseView,
    onSave: (price: Money?, cond: Condition?, qty: Int?, date: String?) -> Unit,
) {
    var showDatePicker by remember(acquisition.id) { mutableStateOf(false) }
    PurchaseDate(acquisition.createdAt) { showDatePicker = true }
    if (showDatePicker) {
        PurchaseDatePicker(acquisition.createdAt, onDismiss = { showDatePicker = false }) { day ->
            onSave(null, null, null, day)
        }
    }
}

/**
 * The calendar for a purchase day, shared by the purchase list and the add dialog. The picker
 * counts in UTC midnights; reading the day in another zone would shift it by one.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun PurchaseDatePicker(initial: Instant?, onDismiss: () -> Unit, onPick: (day: String) -> Unit) {
    val initialMillis = remember(initial) {
        initial?.calendarDay()?.atStartOfDay(ZoneOffset.UTC)?.toInstant()?.toEpochMilli()
    }
    val dpState = rememberDatePickerState(initialSelectedDateMillis = initialMillis)
    DatePickerDialog(
        onDismissRequest = onDismiss,
        confirmButton = {
            TextButton(onClick = {
                onDismiss()
                dpState.selectedDateMillis?.let { ms ->
                    val d = Instant.ofEpochMilli(ms).atZone(ZoneOffset.UTC).toLocalDate()
                    onPick("%04d-%02d-%02d".format(d.year, d.monthValue, d.dayOfMonth))
                }
            }) { Text(stringResource(R.string.common_ok)) }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text(stringResource(R.string.common_cancel)) }
        }
    ) {
        DatePicker(state = dpState)
    }
}

/** Width of the quantity field: room for "×", three digits and the "Quantity" label. */
private val COUNT_WIDTH = 96.dp
