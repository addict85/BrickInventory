package ch.brickinventoryapp.finances.ui.viewmodel

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import ch.brickinventoryapp.dataapi.account.AccountRepository
import ch.brickinventoryapp.dataapi.device.PasskeyOrigin
import ch.brickinventoryapp.dataapi.finances.VouchersRepository
import ch.brickinventoryapp.dataapi.message.MessageChannel
import ch.brickinventoryapp.finances.ui.VoucherUiState
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.file.FileReader
import ch.brickinventoryapp.model.local.Local
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.session.Session
import ch.brickinventoryapp.state.ui.PageState
import ch.brickinventoryapp.state.ui.StepUpGate
import ch.brickinventoryapp.state.ui.confirmWithPasskey
import ch.brickinventoryapp.state.ui.stepUpKind
import ch.brickinventoryapp.state.ui.viewmodel.Requests
import ch.brickinventoryapp.state.ui.viewmodel.Revalidated
import ch.brickinventoryapp.state.ui.viewmodel.Texts
import ch.brickinventoryapp.state.ui.viewmodel.WHILE_SHOWN
import ch.brickinventoryapp.state.ui.viewmodel.revalidated
import ch.brickinventoryapp.uistate.Load
import ch.brickinventoryapp.uistate.PasskeyAsk
import ch.brickinventoryapp.uistate.StepUpPrompt
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.onEach
import kotlinx.coroutines.flow.onStart
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * Vouchers in one's own profile. The server reads the PDF and checks the values, once for both apps; here it is only
 * displayed. Bound to the destination: a balance query across all cards ends with the page, the server has saved every
 * card that finished. Form, secret steps, plain text and balance queries are collaborators on one page state.
 */
@HiltViewModel
@Suppress("LongParameterList") // Hilt fills the collaborators; session and passkey origin only serve the step-up gate.
public class VoucherViewModel @Inject constructor(
    private val repo: VouchersRepository,
    private val texts: Texts,
    reader: FileReader,
    private val messages: MessageChannel,
    private val account: AccountRepository,
    saved: SavedStateHandle,
    private val session: Session,
    private val passkeyOrigin: PasskeyOrigin,
) : ViewModel() {

    /** Form, dialogs and runs; the list itself is the store's ([listing]). */
    private val _state = MutableStateFlow(saved.restoredForm(VoucherUiState()))

    /** Revealing asks for a proof once per window (server: revealRelease.ts); a passkey works next to the password. */
    internal val gate = StepUpGate(viewModelScope, passkeyWithPassword = true) { account.stepUpKind() }
    internal val stepUp: StateFlow<StepUpPrompt?> = gate.prompt
    private val page = VoucherPage(repo, texts, messages, PageState(_state), viewModelScope, gate)

    internal val form = VoucherEditing(page, reader, saved) { state.value.vouchers }
    internal val plaintext = VoucherPlaintext(_state) { step, id -> steps.request(step, id) }
    internal val steps: VoucherSteps = VoucherSteps(page, plaintext::reveal)
    internal val balances = VoucherBalances(page, { state.value.vouchers }, ::loadVouchers)

    /** „Try again“, and the end of a balance query: the server changed the amounts. */
    private val again = Requests()

    // The switch is read on entering the page, before the list: it does not change with every reload.
    private val listing = flowOf(Unit).revalidated(
        { repo.observeVouchers() },
        { repo.refreshVouchers() },
        again.onStart {
            loadRemoveEmpty()
            emit(Unit)
        },
        report = { messages.show(texts.messageForSnackbar(it)) }
    )
        .onEach { l -> form.prefillEdited(l.local.list) }

    /** The stored list shows at once; without network it stays as it is, without an offline mark (as before). */
    public val state: StateFlow<VoucherUiState> = combine(
        _state,
        listing.onStart {
            emit(Revalidated(Local(emptyList(), null), Load.Loads))
        }
    ) { st, l ->
        st.copy(vouchers = l.local.list, fetch = if (l.fetch is Load.Data) Load.Data(Unit) else l.fetch)
    }.stateIn(viewModelScope, WHILE_SHOWN, _state.value)

    public fun loadVouchers() {
        again.request()
    }

    /**
     * The switch as the server stored it, on entering the page. Not part of the list's refresh: the list
     * reloads after every change, the switch does not change with it.
     */
    private suspend fun loadRemoveEmpty() {
        val r = account.getSettings()
        if (r is Outcome.Success) _state.update { it.copy(removeEmpty = r.data.removeEmptyVouchers) }
    }

    /** The switch follows the server: until it answers, the old state stays. */
    public fun setRemoveEmpty(on: Boolean) {
        viewModelScope.launch {
            when (val r = account.setRemoveEmptyVouchers(on)) {
                is Outcome.Success -> _state.update { it.copy(removeEmpty = on) }
                is Outcome.Failure -> messages.show(texts.messageForSnackbar(r))
            }
        }
    }

    /** On leaving the page: the secrets and a running step along with it. */
    public fun leaveVouchers() {
        plaintext.forget()
        steps.cancel()
        gate.cancel()
    }

    internal fun stepUpConfirm(value: String): Unit = gate.confirm(value)
    internal fun stepUpPasskey(ask: PasskeyAsk): Unit = gate.confirmWithPasskey(account, session, ask, passkeyOrigin)
    internal fun stepUpCancel() {
        gate.cancel()
        steps.cancel()
    }

    /** The UI does the copying (the clipboard is tied to the composition). */
    public fun reportVoucherCopied(isNumber: Boolean): Unit =
        page.report(if (isNumber) R.string.vouchers_copied_number else R.string.vouchers_copied_pin)

    /** „Undo“ in the snackbar: the server still has the card, with PIN and PDF. */
    public fun restoreVoucher(id: Int) {
        deletedAcknowledge()
        viewModelScope.launch {
            when (val r = repo.restore(id)) {
                is Outcome.Success -> page.report(R.string.vouchers_restored)
                is Outcome.Failure -> messages.show(texts.messageForSnackbar(r))
            }
        }
    }

    /** The snackbar is gone without „undo“; the server's cleanup removes the card later. */
    public fun deletedAcknowledge(): Unit = _state.update { it.copy(deleted = null) }
}

/** Whole amounts without ".0": a voucher reads 400, not 400.0. */
internal fun amountAsText(amount: Money): String = amount.asBigDecimal().stripTrailingZeros().toPlainString()

/**
 * An input into a field that carries the server's mask: the mask is a
 * whole. Typing replaces it, deleting empties the field — „…123“ or the digits
 * „1234“ out of „…1234“ would be a new, wrong number.
 */
internal fun inputViaMask(old: String, newValue: String, isMask: Boolean): String = when {
    !isMask -> newValue
    old in newValue -> newValue.replace(old, "")
    // Only characters removed: deleted. Otherwise replaced (selected and retyped, pasted).
    isSubsequence(newValue, old) -> ""
    else -> newValue
}

private fun isSubsequence(part: String, whole: String): Boolean {
    var i = 0
    for (c in whole) if (i < part.length && part[i] == c) i++
    return i == part.length
}

/** A voucher PDF has one or two pages; above that the app does not even read it in. */
internal const val VOUCHER_MAX_BYTES = 20L * 1024 * 1024
