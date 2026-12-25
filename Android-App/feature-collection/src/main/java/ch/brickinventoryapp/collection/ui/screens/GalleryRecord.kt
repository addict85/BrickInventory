package ch.brickinventoryapp.collection.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.*
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.res.stringResource
import ch.brickinventoryapp.collection.ui.dialogs.SetImagePreview
import ch.brickinventoryapp.model.domain.CatalogSetView
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.EntryRequest
import ch.brickinventoryapp.model.domain.MemberView
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.AddDialog
import ch.brickinventoryapp.ui.components.FormChecks
import ch.brickinventoryapp.ui.components.QuantityStepper
import ch.brickinventoryapp.ui.components.RequiredField
import ch.brickinventoryapp.ui.components.ScanButton
import ch.brickinventoryapp.ui.components.checked
import ch.brickinventoryapp.ui.components.errorBelow
import ch.brickinventoryapp.ui.components.rememberFormChecks
import ch.brickinventoryapp.ui.components.required
import ch.brickinventoryapp.ui.theme.Shapes
import ch.brickinventoryapp.ui.title
import ch.brickinventoryapp.ui.util.NumericInput
import ch.brickinventoryapp.uiinventory.ui.ConditionRow
import ch.brickinventoryapp.uiinventory.ui.OwnerPicker
import ch.brickinventoryapp.uiinventory.ui.PurchasePriceField
import ch.brickinventoryapp.uiinventory.ui.StorageLocationEntry
import coil3.ImageLoader

/**
 * Enter a set. The STOCK of storage locations is on offer, not the occupied ones:
 * the filter list only contains places where something already sits; entering should
 * also offer an empty shelf as an option.
 */
@Composable
internal fun GalleryRecord(
    uiState: GalleryState,
    events: GalleryEvents,
    imageLoader: ImageLoader,
    onClose: () -> Unit,
    onScan: (() -> Unit)? = null,
) {
    AddSetDialog(
        onScan = onScan,
        onDismiss = onClose,
        onAdd = { wish ->
            onClose()
            events.setRecord(wish)
        },
        householdMembers = uiState.glance.householdMembers,
        defaultCondition = uiState.app.userDefaultCondition ?: Condition.NEW,
        storageLocations = uiState.storage.own.map { it.name },
        default = uiState.storage.default?.name ?: "",
        currency = uiState.app.currency,
        suggest = events.suggest,
        preview = SetPreviewSource(uiState.app.serverUrl, imageLoader),
    )
}

/** Where the dialog loads the chosen set's image from; without it, the dialog shows none. */
public class SetPreviewSource(public val serverUrl: String, public val imageLoader: ImageLoader)

/** Without a household, send nothing at all — the server then stays on one's own account. */
private fun ownerForEntry(members: List<MemberView>, chosen: Int?): Int? =
    if (members.size > 1) chosen else null

/** If the dialog is already closed, requestFocus throws; then there's nothing left to focus. */
private fun FocusRequester.openFocusIf() {
    try { requestFocus() } catch (_: Exception) { /* dialog already closed */ }
}

@Composable
private fun FocusAfterPause(target: FocusRequester) = LaunchedEffect(Unit) {
    kotlinx.coroutines.delay(120)
    target.openFocusIf()
}

/**
 * What is wrong with the set number (null: nothing). The field says it only once left or sent
 * ([FormChecks]), so "75192-" doesn't already count as an error while typing.
 */
internal fun numberError(number: String, byName: Boolean = false): Int? = when {
    number.isBlank() -> R.string.record_number_missing
    !NumericInput.isSetNumber(number) -> if (byName) R.string.record_number_pick else R.string.record_number_invalid
    else -> null
}

@Composable
public fun AddSetDialog(
    onDismiss: () -> Unit,
    onAdd: (EntryRequest) -> Unit,
    defaultCondition: Condition = Condition.NEW,
    /** Household accounts — without sub-accounts, the picker stays hidden. */
    householdMembers: List<MemberView> = emptyList(),
    /** Stock of storage locations — empty means: there are none yet, then it's typed in. */
    storageLocations: List<String> = emptyList(),
    /**
     * The location that should already show (the star from settings); empty means
     * no default.
     */
    default: String = "",
    /** Shown at the purchase price; [CurrencyCode.NONE] shows none. */
    currency: CurrencyCode = CurrencyCode.NONE,
    /** Tests only: a blinking cursor never lets Robolectric settle. */
    immediatelyFocus: Boolean = true,
    /** Switch to the scanner from the number field; the same dialog then opens with the scanned set. */
    onScan: (() -> Unit)? = null,
    /** Catalog sets for the typed text; set, the field takes names too and offers what fits. */
    suggest: (suspend (String) -> List<CatalogSetView>)? = null,
    preview: SetPreviewSource? = null,
) {
    var setNumber by rememberSaveable { mutableStateOf("") }
    // Only a set the field names in full shows its image: no image request per keystroke.
    var found by remember { mutableStateOf<CatalogSetView?>(null) }
    val byName = suggest != null
    var quantity  by rememberSaveable { mutableIntStateOf(1) }
    // Key is the default: if it only arrives after the dialog opens, the field
    // takes it over; whatever someone has typed in the meantime stays, because the default
    // only changes once.
    var storageLocation  by rememberSaveable(default) { mutableStateOf(default) }

    // ── The cursor lands in the set field right away ──
    //
    // LaunchedEffect(Unit) runs once per display; the short pause before it is needed
    // because the field isn't laid out yet on the first pass and requestFocus()
    // would otherwise hit nothing.
    val setFieldFocus = remember { FocusRequester() }
    if (immediatelyFocus) FocusAfterPause(setFieldFocus)
    var purchasePrice by rememberSaveable { mutableStateOf("") }
    // As in the web app: a price paid in euros abroad goes in as euros and the server converts it.
    val accountCurrency = currency.takeIf { it.known } ?: CurrencyCode.DEFAULT
    var paidIn by rememberSaveable(accountCurrency.code) { mutableStateOf(accountCurrency.code) }
    // null: today, decided by the server; the field shows today's date for it.
    var purchaseDay by rememberSaveable { mutableStateOf<String?>(null) }
    var condition by rememberSaveable { mutableStateOf(defaultCondition) }
    // Pre-filled with one's own account: whoever chooses nothing enters for themself —
    // the same behavior as before the household view.
    var owner by remember(householdMembers) {
        mutableStateOf(householdMembers.firstOrNull { it.isSelf }?.id)
    }
    val keyboard  = LocalSoftwareKeyboardController.current
    // Add stays tappable and then marks the empty field: gray with no reason left
    // you guessing why nothing happened.
    val checks = rememberFormChecks()
    val numberField = setNumberField(checks, setNumber, byName)

    fun submit() {
        if (!checks.submit() || numberError(setNumber, byName) != null) return
        if (!NumericInput.priceInvalid(purchasePrice)) {
            // On an unreadable price the dialog stays open; the fields show the error.
            val price = NumericInput.readMoney(purchasePrice)
            onAdd(
                EntryRequest(
                    setNumber = setNumber,
                    quantity = quantity,
                    purchasePrice = price,
                    condition = condition,
                    owner = ownerForEntry(householdMembers, owner),
                    storageLocation = storageLocation.trim().takeIf { it.isNotEmpty() },
                    currency = purchaseCurrency(price != null, paidIn, accountCurrency),
                    purchaseDate = dayOrNull(purchaseDay),
                )
            )
        }
    }

    // The same frame as every entry (AddDialog): title on the left, without an icon.
    AddDialog(
        title = stringResource(R.string.gallery_add_set_title),
        confirm = stringResource(R.string.gallery_add),
        onConfirm = { submit() },
        onCancel = onDismiss,
        changed = setNumber.isNotBlank() || quantity != 1 ||
            condition != defaultCondition || storageLocation != default ||
            purchaseChanged(purchasePrice, paidIn, accountCurrency, purchaseDay),
        // Without its own "please enter set number" line: the same hint three times
        // at 200% pushed the buttons out of frame; what's missing is said by the field once typing starts.
    ) {
        OwnerPicker(householdMembers, owner, { owner = it })
        // The example as help text as in the watchlist-item dialog: a placeholder would disappear
        // with focus, and the dialog focuses the field right away.
        SetNumberField(setNumber, { setNumber = it }, numberField, byName, onScan, setFieldFocus)
        suggest?.let {
            SetSuggestions(setNumber, it, onFound = { set -> found = set }) { picked -> setNumber = picked }
        }
        ChosenSetImage(found, setNumber, preview)
        QuantityStepper(quantity, onFewer = { quantity = (quantity - 1).coerceAtLeast(1) }, onMore = { quantity++ })
        PurchasePriceField(
            purchasePrice,
            { purchasePrice = it },
            stringResource(R.string.gallery_purchase_price),
            CurrencyCode(paidIn),
            onDone = {
                keyboard?.hide()
                submit()
            },
            onCurrency = { paidIn = it.code }
        )
        PurchaseDay(purchaseDay) { purchaseDay = it }
        ConditionRow(condition = condition, onConditionChange = { condition = it })
        StorageLocationEntry(storageLocation, storageLocations, { storageLocation = it })
    }
}

/** The image of the set the field names in full; nothing before one is chosen or once the text moves on. */
@Composable
private fun ChosenSetImage(found: CatalogSetView?, text: String, source: SetPreviewSource?) {
    val set = found?.takeIf { it.named(text) }
    if (set == null || source == null) return
    SetImagePreview(source.serverUrl, set.imageLocal, set.imageUrl, set.name ?: set.setNumber, source.imageLoader)
}

/** The set number as a required field of [checks], with the sentence of what is wrong with it. */
@Composable
internal fun setNumberField(checks: FormChecks, number: String, byName: Boolean): RequiredField {
    val problem = numberError(number, byName)
    return checks.required(problem != null, problem?.let { stringResource(it) }.orEmpty())
}

/** The set-number field; [byName]: it takes names too, for the catalog's suggestions below it. */
@Composable
internal fun SetNumberField(
    value: String,
    onValue: (String) -> Unit,
    field: RequiredField,
    byName: Boolean,
    onScan: (() -> Unit)?,
    focus: FocusRequester,
) {
    OutlinedTextField(
        value = value,
        onValueChange = { onValue(if (byName) it.take(QUERY_MAX) else NumericInput.setNumber(it)) },
        label = { Text(stringResource(if (byName) R.string.gallery_set_by_number_or_name else R.string.gallery_set_number)) },
        isError = field.showsError,
        supportingText = {
            errorBelow(field)?.invoke()
                ?: Text(stringResource(if (byName) R.string.gallery_set_number_or_name else R.string.gallery_set_number_placeholder))
        },
        trailingIcon = onScan?.let { scan -> { ScanButton(scan) } },
        modifier = Modifier.fillMaxWidth().focusRequester(focus).checked(field), singleLine = true,
        shape = Shapes.field,
        keyboardOptions = NumericInput.setNumberKeyboard()
    )
}
