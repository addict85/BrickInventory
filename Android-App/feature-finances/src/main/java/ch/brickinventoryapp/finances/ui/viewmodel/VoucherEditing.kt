package ch.brickinventoryapp.finances.ui.viewmodel

import androidx.lifecycle.SavedStateHandle
import ch.brickinventoryapp.finances.ui.VoucherUiState
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.VoucherInfo
import ch.brickinventoryapp.model.domain.VoucherStorage
import ch.brickinventoryapp.model.domain.VoucherView
import ch.brickinventoryapp.model.file.FileReader
import ch.brickinventoryapp.model.file.FileRef
import ch.brickinventoryapp.model.file.Read
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.uistate.Operation
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/**
 * The form: create, edit and import from a PDF, one path for all three. The server reads the PDF
 * and checks the values; here they are only collected. Number and PIN are secrets and never go
 * into [saved], which Android writes to disk.
 */
internal class VoucherEditing(
    private val page: VoucherPage,
    private val reader: FileReader,
    private val saved: SavedStateHandle,
    private val vouchers: () -> List<VoucherView>,
) {
    private val repo = page.repo
    private val texts = page.texts
    private val messages = page.messages
    private val state = page.state

    /** After a process death the edited card has no number; its mask means "unchanged". */
    fun prefillEdited(list: List<VoucherView>) {
        state.update { st ->
            val g = list.find { it.id == st.edited }.takeIf { st.number.isEmpty() } ?: return@update st
            st.copy(number = g.number, pin = g.pin ?: st.pin)
        }
    }

    fun setField(number: String? = null, pin: String? = null, amount: String? = null, currency: String? = null) {
        state.update {
            it.copy(number = number ?: it.number, pin = pin ?: it.pin, amount = amount ?: it.amount, currency = currency ?: it.currency)
        }
        keepForm()
    }

    /**
     * An existing voucher into the form; the PDF stays as it is. Number and PIN come as plain text
     * if it has already been fetched, otherwise as a mask: the server takes the mask as "unchanged".
     */
    fun edit(id: Int) {
        val g = vouchers().find { it.id == id } ?: return
        val clear = state.value.plaintext[id]
        state.update {
            it.copy(
                edited = g.id,
                number = clear?.number ?: g.number,
                pin = clear?.pin ?: g.pin.orEmpty(),
                amount = amountAsText(g.amount),
                currency = g.currency.code,
                pdfName = null
            )
        }
        keepForm()
    }

    fun clear() {
        state.update { it.copy(edited = null, number = "", pin = "", amount = "", currency = CurrencyCode.DEFAULT.code, pdfName = null) }
        keepForm()
    }

    /** With a file the server reads from it what the fields do not provide: a PDF AND a typed amount work. */
    fun save(file: FileRef?) = persist(
        file?.let { d ->
            suspend { (reader.readAtMost(d, VOUCHER_MAX_BYTES) as? Read.Content)?.let { it.type to it.bytes } }
        }
    )

    /** The file as a read function — this way the test checks the PDF path without a reader. */
    fun persist(file: (suspend () -> Pair<String?, ByteArray>?)?) {
        page.scope.launch {
            val s = state.value
            state.update { it.copy(save = Operation.Running) }
            try {
                when {
                    s.edited != null -> info(s)?.let { handleResponse(repo.edit(s.edited, it)) }
                    file != null -> fromPdf(s, file)
                    else -> info(s)?.let { handleResponse(repo.create(it)) }
                }
            } finally {
                state.update { it.copy(save = Operation.Done) }
            }
        }
    }

    /** The typed values, or null with a message when the amount is no number. */
    private fun info(s: VoucherUiState): VoucherInfo? {
        val amount = Money.fromText(s.amount.replace(',', '.')) ?: return null.also { page.report(R.string.vouchers_amount_invalid) }
        return VoucherInfo(
            number = s.number.trim(),
            pin = s.pin.trim().ifEmpty { null },
            amount = amount,
            currency = CurrencyCode(s.currency.trim())
        )
    }

    private suspend fun fromPdf(s: VoucherUiState, file: suspend () -> Pair<String?, ByteArray>?) {
        val (readType, bytes) = file() ?: return page.report(R.string.csv_upload_unreadable)
        val type = readType ?: "application/pdf"
        // The server only accepts PDF; rejecting it here saves the upload.
        if (type != "application/pdf") return page.report(R.string.vouchers_only_pdf)
        val r = repo.fromPdf(
            fileName = s.pdfName ?: "gutschein.pdf",
            type = type,
            content = bytes,
            number = s.number,
            pin = s.pin,
            amount = s.amount.replace(',', '.'),
            currency = s.currency
        )
        val g = when (r) {
            is Outcome.Success -> r.data as? VoucherStorage.Incomplete
            is Outcome.Failure -> null
        } ?: return handleResponse(r)
        // 422: what the server could read goes into the form — the user fills in the rest and sends the same file.
        state.update {
            it.copy(
                number = it.number.ifEmpty { g.number.orEmpty() },
                pin = it.pin.ifEmpty { g.pin.orEmpty() },
                amount = it.amount.ifEmpty { g.amount?.let(::amountAsText).orEmpty() },
                currency = g.currency?.code ?: it.currency
            )
        }
        keepForm()
        page.report(R.string.vouchers_pdf_incomplete)
    }

    private fun handleResponse(r: Outcome<VoucherStorage>) {
        when (r) {
            is Outcome.Success -> {
                val stack = (r.data as? VoucherStorage.Saved)?.takeIf { it.newValue != null }
                // Two quantity forms instead of "%1$d angelegt": Lint otherwise reports PluralsCandidate.
                messages.show(
                    if (stack == null) {
                        texts.text(R.string.vouchers_saved)
                    } else {
                        texts.text(
                            R.string.vouchers_import_done,
                            texts.quantity(R.plurals.csv_upload_new, stack.newValue ?: 0, stack.newValue ?: 0),
                            texts.quantity(R.plurals.csv_upload_updated, stack.changed ?: 0, stack.changed ?: 0)
                        )
                    }
                )
                clear()
            }
            is Outcome.Failure -> messages.show(texts.messageForSnackbar(r))
        }
    }

    /**
     * The form into the saved state, after every change to it; number and PIN stay out. Not by
     * collecting the state: a collector would count as an observer and load the page.
     */
    private fun keepForm() {
        val s = state.value
        saved[EDITED] = s.edited
        saved[AMOUNT] = s.amount
        saved[CURRENCY] = s.currency
    }
}

/** The form part of the saved state, for the page's first state after a process death. */
internal fun SavedStateHandle.restoredForm(s: VoucherUiState) =
    s.copy(edited = this[EDITED], amount = this[AMOUNT] ?: "", currency = this[CURRENCY] ?: CurrencyCode.DEFAULT.code)

private const val EDITED = "voucher.edited"
private const val AMOUNT = "voucher.amount"
private const val CURRENCY = "voucher.currency"
