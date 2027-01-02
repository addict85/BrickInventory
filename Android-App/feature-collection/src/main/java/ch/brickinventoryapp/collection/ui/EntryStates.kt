package ch.brickinventoryapp.collection.ui

import ch.brickinventoryapp.model.domain.EntryRequest
import ch.brickinventoryapp.uistate.Operation
import ch.brickinventoryapp.uistate.Returned
import ch.brickinventoryapp.uistate.ScannerOrigin

/** The barcode and OCR scanner's state: its own flow, so a scan's many interim states redraw no tab. */
public data class BarcodeUiState(
    val result: String? = null,
    /** A set already in the collection: the gallery opens its detail and acknowledges. */
    val foundSet: String? = null,
    /** A barcode scanned from the gallery's search: this set number goes into the search field. */
    val searchFor: String? = null,
    /** Where the running scan came from. */
    val source: ScannerOrigin = ScannerOrigin.GALLERY,
    /**
     * The scan found no set number: whoever embeds the scanner opens its manual entry. A field, not a call,
     * because the unsuccessful paths live in the ViewModel and each screen has its own entry dialog.
     */
    val requestManualEntry: Boolean = false,
    /** With [requestManualEntry]: what the form starts with and why it opens. */
    val returned: Returned<EntryRequest>? = null,
    /** The scan was for the gallery's search and found nothing to put there: the field takes the focus. */
    val focusSearch: Boolean = false,
    val forPartList: String? = null,
    val setName: String? = null,
    val imageUrl: String? = null,
    val imageLocal: String? = null,
    val year: Int? = null,
    val pieces: Int? = null,
    val theme: String? = null,
    val minifigs: Int? = null,
    /** How many times the scanned set is already in the collection; 0 = not at all. */
    val ownershipQuantity: Int = 0,
    // Set before the add starts, so a second tap cannot enter the same set twice.
    val add: Operation = Operation.Done,
    /** The number is a guess (no matched EAN, or read by text recognition); the dialog says so. */
    val uncertain: Boolean = false,
) {
    /** What the entry form opens with; null: nothing asks for it. */
    public val manual: Returned<EntryRequest>?
        get() = if (requestManualEntry) returned ?: Returned(EntryRequest("")) else null
}

/**
 * Which check runs before a set is entered. Checking is visible and halts, so the next scan cannot start
 * while the previous set is still being checked; entering runs in the background.
 */
internal enum class CheckPhase {
    /** EAN → set number. The long part: up to eight Rebrickable calls. */
    BARCODE,

    /** Is the set already in view? */
    STOCK,

    // The three creating steps the server reports (`src/contract/sets.ts`), visible for a large set.
    /** Fetch master data: name, part count, year. */
    CREATE_MASTER_DATA,

    /** Download the image. */
    CREATE_IMAGE,

    /** Core data and image are done, cleanup is missing. */
    CREATE_COMPLETION,
}

/**
 * [identifier]: the EAN or set number being checked, so fast scanning shows WHICH set is meant. [writing]: the
 * server already creates it, so the display can only be left, not cancelled.
 */
internal data class CheckStep(
    val identifier: String,
    val phase: CheckPhase,
    val writing: Boolean = false,
)

/** The check before entering, shared by barcode, text recognition and manual entry; its own flow like the scanner. */
internal data class EntryUiState(
    val check: CheckStep? = null,
)
