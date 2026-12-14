package ch.brickinventoryapp.finances.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.UploadFile
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import ch.brickinventoryapp.finances.ui.VoucherUiState
import ch.brickinventoryapp.finances.ui.viewmodel.inputViaMask
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.PIN_MASK_DISPLAY
import ch.brickinventoryapp.model.domain.isMaskedNumber
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.ButtonRow
import ch.brickinventoryapp.ui.components.Prompt
import ch.brickinventoryapp.ui.components.SelectionField
import ch.brickinventoryapp.ui.components.announce
import ch.brickinventoryapp.ui.components.secondaryButtonColors
import ch.brickinventoryapp.ui.components.secondaryButtonRand
import ch.brickinventoryapp.ui.components.withFont
import ch.brickinventoryapp.ui.theme.Shapes
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.ui.util.NumericInput
import ch.brickinventoryapp.uistate.running

/**
 * The form for creating and editing as a sheet from the bottom, right away fully open: half open
 * the buttons sat beneath the edge. The fields scroll, the buttons stay fixed at the bottom
 * above the keyboard.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun VoucherFormSheet(
    uiState: VoucherUiState,
    pdfSelected: Boolean,
    onField: (number: String?, pin: String?, amount: String?, currency: String?) -> Unit,
    onPdfChoose: () -> Unit,
    onSave: () -> Unit,
    onClose: () -> Unit,
) {
    // Save stays tappable and then marks what is missing, as with the set dialog.
    var checked by rememberSaveable { mutableStateOf(false) }
    val error = if (checked) voucherError(uiState.number, uiState.amount, pdfSelected) else emptyList()
    val numberMissing = VoucherField.NUMBER in error
    val amountMissing = VoucherField.AMOUNT in error
    val numberFocus = remember { FocusRequester() }
    val amountFocus = remember { FocusRequester() }
    val initial = rememberSaveable { listOf(uiState.number, uiState.pin, uiState.amount, uiState.currency) }
    val changed = pdfSelected || listOf(uiState.number, uiState.pin, uiState.amount, uiState.currency) != initial
    val sheetState = discardGuardedSheet(changed, onClose)
    ModalBottomSheet(onDismissRequest = onClose, sheetState = sheetState) {
        Column(Modifier.fillMaxWidth().imePadding()) {
            Column(
                Modifier.weight(1f, fill = false).fillMaxWidth().verticalScroll(rememberScrollState())
                    .padding(horizontal = Spacing.large),
                verticalArrangement = Arrangement.spacedBy(Spacing.small),
            ) {
                Text(
                    stringResource(if (uiState.edited != null) R.string.vouchers_edit else R.string.vouchers_add),
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.Bold,
                    modifier = Modifier.semantics { heading() },
                )

                VoucherNumberField(uiState, numberMissing, numberFocus, onField)

                PinAndAmount(uiState, amountMissing, amountFocus, onField)

                SelectionField(
                    stringResource(R.string.settings_currency),
                    CURRENCIES.map { it to it },
                    uiState.currency,
                    { onField(null, null, null, it) },
                    Modifier.fillMaxWidth()
                )

                // Only when creating: a voucher gets its PDF once.
                if (uiState.edited == null) PdfChoice(pdfSelected, onPdfChoose)
            }
            HorizontalDivider(Modifier.padding(top = Spacing.small))
            ButtonRow(
                confirm = stringResource(R.string.settings_save),
                onConfirm = {
                    checked = true
                    when (voucherError(uiState.number, uiState.amount, pdfSelected).firstOrNull()) {
                        VoucherField.NUMBER -> numberFocus.focusIfPresent()
                        VoucherField.AMOUNT -> amountFocus.focusIfPresent()
                        null -> onSave()
                    }
                },
                onCancel = onClose,
                running = uiState.save.running,
                modifier = Modifier.padding(horizontal = Spacing.large, vertical = Spacing.medium),
            )
        }
    }
}

/**
 * Number, PIN, amount and a chosen PDF exist only in the form: once [changed], a tap on the scrim, a swipe or
 * Back asks first, like AddDialog. Cancel keeps closing without a question.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun discardGuardedSheet(changed: Boolean, onClose: () -> Unit): SheetState {
    val changedNow by rememberUpdatedState(changed)
    var discardAsk by rememberSaveable { mutableStateOf(false) }
    if (discardAsk) {
        Prompt(
            title = stringResource(R.string.record_discard_title),
            text = stringResource(R.string.record_discard_text),
            confirm = stringResource(R.string.record_discard),
            onConfirm = {
                discardAsk = false
                onClose()
            },
            onCancel = { discardAsk = false },
        )
    }
    return rememberBottomSheetState(
        initialValue = SheetValue.Hidden,
        enabledValues = setOf(SheetValue.Hidden, SheetValue.Expanded),
        confirmValueChange = { target -> (target != SheetValue.Hidden || !changedNow).also { if (!it) discardAsk = true } },
    )
}

/** A field of the voucher form that is missing or unreadable before saving. */
internal enum class VoucherField { NUMBER, AMOUNT }

/**
 * What is missing before saving, in field order. With a PDF, the server reads
 * what is empty; an unreadable amount stays an error regardless.
 */
internal fun voucherError(number: String, amount: String, withPdf: Boolean): List<VoucherField> = buildList {
    if (!withPdf && number.isBlank()) add(VoucherField.NUMBER)
    val unreadable = amount.replace(',', '.').trim().toDoubleOrNull() == null
    if (if (withPdf) amount.isNotBlank() && unreadable else unreadable) add(VoucherField.AMOUNT)
}

/** If the sheet is already closed, requestFocus throws; then there is nothing left to focus. */
private fun FocusRequester.focusIfPresent() {
    try { requestFocus() } catch (_: IllegalStateException) { /* sheet already closed */ }
}

private val CURRENCIES = CurrencyCode.SELECTABLE.map { it.code }

/** The voucher number; masked by the server until it is typed anew. */
@Composable
private fun VoucherNumberField(
    uiState: VoucherUiState,
    numberMissing: Boolean,
    numberFocus: FocusRequester,
    onField: (number: String?, pin: String?, amount: String?, currency: String?) -> Unit,
) {
    val numberMask = isMaskedNumber(uiState.number)
    OutlinedTextField(
        shape = Shapes.field,
        value = uiState.number,
        onValueChange = {
            onField(NumericInput.quantity(inputViaMask(uiState.number, it, numberMask)), null, null, null)
        },
        label = { Text(stringResource(R.string.vouchers_number)) },
        isError = numberMissing,
        supportingText = when {
            numberMissing -> { { Text(stringResource(R.string.vouchers_number_missing), Modifier.announce()) } }
            numberMask -> { { Text(stringResource(R.string.vouchers_mask_hint)) } }
            else -> null
        },
        singleLine = true,
        keyboardOptions = NumericInput.integerKeyboard(),
        modifier = Modifier.fillMaxWidth().focusRequester(numberFocus),
    )
}

/** PIN and amount side by side; the amount marks itself when missing or unreadable. */
@Composable
private fun PinAndAmount(
    uiState: VoucherUiState,
    amountMissing: Boolean,
    amountFocus: FocusRequester,
    onField: (number: String?, pin: String?, amount: String?, currency: String?) -> Unit,
) {
    Row(horizontalArrangement = Arrangement.spacedBy(Spacing.small)) {
        val pinMask = uiState.pin == PIN_MASK_DISPLAY
        OutlinedTextField(
            shape = Shapes.field,
            value = uiState.pin,
            onValueChange = { onField(null, NumericInput.quantity(inputViaMask(uiState.pin, it, pinMask)), null, null) },
            label = { Text(stringResource(R.string.vouchers_pin)) },
            singleLine = true,
            keyboardOptions = NumericInput.integerKeyboard(),
            modifier = Modifier.weight(1f),
        )
        OutlinedTextField(
            shape = Shapes.field,
            value = uiState.amount,
            onValueChange = { onField(null, null, NumericInput.price(it), null) },
            label = { Text(stringResource(R.string.vouchers_amount)) },
            // The same check as for the gallery's price fields; whether the amount is mandatory
            // and how high it may be is decided solely by the server.
            isError = amountMissing || NumericInput.priceInvalid(uiState.amount),
            supportingText = {
                if (NumericInput.priceInvalid(uiState.amount)) {
                    Text(stringResource(R.string.record_price_invalid, *NumericInput.amountExamples()), Modifier.announce())
                } else if (amountMissing) Text(stringResource(R.string.vouchers_amount_invalid), Modifier.announce())
            },
            singleLine = true,
            // price/priceKeyboard and not an integer: a voucher can
            // be denominated in cents. `price` allows EXACTLY ONE separator
            // — „12.3.4" would otherwise be typeable and would only surface
            // on conversion, and then as a silent zero amount.
            keyboardOptions = NumericInput.priceKeyboard(),
            modifier = Modifier.weight(1f).focusRequester(amountFocus),
        )
    }
}

/** Choose the voucher's PDF, with what was chosen and what the PDF is for. */
@Composable
private fun PdfChoice(pdfSelected: Boolean, onPdfChoose: () -> Unit) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.small)
    ) {
        OutlinedButton(onClick = onPdfChoose, colors = secondaryButtonColors(), border = secondaryButtonRand()) {
            Icon(Icons.Default.UploadFile, null, Modifier.size(withFont(18.dp)))
            Spacer(Modifier.width(Spacing.small))
            Text(stringResource(R.string.vouchers_pick_pdf))
        }
        if (pdfSelected) {
            Text(
                stringResource(R.string.vouchers_pdf_chosen),
                style = MaterialTheme.typography.bodySmall,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
    Text(
        stringResource(R.string.vouchers_pdf_hint),
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
}
