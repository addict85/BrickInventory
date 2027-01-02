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
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import ch.brickinventoryapp.collection.ui.dialogs.SetImagePreview
import ch.brickinventoryapp.collection.ui.viewmodel.EntryViewModel
import ch.brickinventoryapp.model.domain.CatalogSetView
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.EntryRequest
import ch.brickinventoryapp.model.domain.MemberView
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.session.AppUiState
import ch.brickinventoryapp.state.ui.ScopeUiState
import ch.brickinventoryapp.state.ui.StorageUiState
import ch.brickinventoryapp.ui.components.AddDialog
import ch.brickinventoryapp.ui.components.FormChecks
import ch.brickinventoryapp.ui.components.FormOpening
import ch.brickinventoryapp.ui.components.RequiredField
import ch.brickinventoryapp.ui.components.ScanButton
import ch.brickinventoryapp.ui.components.checked
import ch.brickinventoryapp.ui.components.errorBelow
import ch.brickinventoryapp.ui.components.rememberFormChecks
import ch.brickinventoryapp.ui.components.rememberFormOpening
import ch.brickinventoryapp.ui.components.required
import ch.brickinventoryapp.ui.theme.Shapes
import ch.brickinventoryapp.ui.title
import ch.brickinventoryapp.ui.util.NumericInput
import coil3.ImageLoader

/**
 * Enter a set. The STOCK of storage locations is on offer, not the occupied ones:
 * the filter list only contains places where something already sits; entering should
 * also offer an empty shelf as an option.
 */
@Composable
internal fun GalleryRecord(
    account: RecordAccount,
    form: FormOpening<EntryRequest>,
    imageLoader: ImageLoader,
    onRecord: (EntryRequest) -> Unit,
    suggest: (suspend (String) -> List<CatalogSetView>)?,
    onScan: (() -> Unit)? = null,
) {
    if (!form.open) return
    AddSetDialog(
        onScan = onScan?.let { scan ->
            {
                form.close()
                scan()
            }
        },
        onDismiss = form::close,
        onAdd = { request ->
            form.close()
            onRecord(request)
        },
        householdMembers = account.glance.householdMembers,
        defaultCondition = account.app.userDefaultCondition ?: Condition.NEW,
        storageLocations = account.storage.own.map { it.name },
        default = account.storage.default?.name ?: "",
        currency = account.app.currency,
        suggest = suggest,
        preview = SetPreviewSource(account.app.serverUrl, imageLoader),
        start = form.start,
        problem = form.reason,
    )
}

/** What the entry form takes from the account: defaults, household and storage locations. */
internal class RecordAccount(val app: AppUiState, val glance: ScopeUiState, val storage: StorageUiState)

/**
 * The entry form above a destination that has none of its own (the catalog): it opens only for an entry the server
 * refused, so quantity, price and place are not lost with the dialog they were typed in.
 */
@Composable
internal fun RefusedEntryRoute(vm: EntryViewModel, imageLoader: ImageLoader) {
    val app by vm.state.collectAsStateWithLifecycle()
    val glance by vm.viewport.collectAsStateWithLifecycle()
    val storage by vm.storageState.collectAsStateWithLifecycle()
    val barcode by vm.barcodeState.collectAsStateWithLifecycle()
    val form = rememberFormOpening(barcode.manual, vm::acknowledgeManualEntry)
    GalleryRecord(RecordAccount(app, glance, storage), form, imageLoader, onRecord = vm::addSet, suggest = vm::suggestSets)
}

/** Where the dialog loads the chosen set's image from; without it, the dialog shows none. */
public class SetPreviewSource(public val serverUrl: String, public val imageLoader: ImageLoader)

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
    /** An entry that came back, or the number a scan read: the fields start with it. */
    start: EntryRequest? = null,
    /** Why the dialog opened by itself. */
    problem: String? = null,
) {
    var setNumber by rememberSaveable { mutableStateOf(start?.setNumber.orEmpty()) }
    // Only a set the field names in full shows its image: no image request per keystroke.
    var found by remember { mutableStateOf<CatalogSetView?>(null) }
    val byName = suggest != null
    val defaults = EntryDefaults(householdMembers, defaultCondition, default, storageLocations, currency)
    val form = rememberEntryForm(defaults, start = start)

    // ── The cursor lands in the set field right away ──
    //
    // LaunchedEffect(Unit) runs once per display; the short pause before it is needed
    // because the field isn't laid out yet on the first pass and requestFocus()
    // would otherwise hit nothing.
    val setFieldFocus = remember { FocusRequester() }
    if (immediatelyFocus) FocusAfterPause(setFieldFocus)
    val keyboard  = LocalSoftwareKeyboardController.current
    // Add stays tappable and then marks the empty field: gray with no reason left
    // you guessing why nothing happened.
    val checks = rememberFormChecks()
    val numberField = setNumberField(checks, setNumber, byName)

    fun submit() {
        if (!checks.submit() || numberError(setNumber, byName) != null) return
        form.request(setNumber)?.let(onAdd)
    }

    // The same frame as every entry (AddDialog): title on the left, without an icon.
    AddDialog(
        title = stringResource(R.string.gallery_add_set_title),
        confirm = stringResource(R.string.gallery_add),
        onConfirm = { submit() },
        onCancel = onDismiss,
        // A number the scan put there is no work of the user's: leaving it does not ask.
        changed = setNumber.isNotBlank() && setNumber != start?.takeIf { it.condition == null }?.setNumber || form.changed,
        problem = problem,
        // Without its own "please enter set number" line: the same hint three times
        // at 200% pushed the buttons out of frame; what's missing is said by the field once typing starts.
    ) {
        EntryOwner(form, defaults)
        // The example as help text as in the watchlist-item dialog: a placeholder would disappear
        // with focus, and the dialog focuses the field right away.
        SetNumberField(setNumber, { setNumber = it }, numberField, byName, onScan, setFieldFocus)
        suggest?.let {
            SetSuggestions(setNumber, it, onFound = { set -> found = set }) { picked -> setNumber = picked }
        }
        ChosenSetImage(found, setNumber, preview)
        EntryFields(form, defaults) {
            keyboard?.hide()
            submit()
        }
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
