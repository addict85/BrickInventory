package ch.brickinventoryapp.finances.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import ch.brickinventoryapp.auth.SecretClipboard
import ch.brickinventoryapp.auth.StepGuard
import ch.brickinventoryapp.finances.ui.CopyJob
import ch.brickinventoryapp.finances.ui.VoucherUiState
import ch.brickinventoryapp.finances.ui.viewmodel.VoucherViewModel
import ch.brickinventoryapp.model.file.FileRef
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.OverlayGuard
import ch.brickinventoryapp.ui.components.PrivacyShield
import ch.brickinventoryapp.ui.components.StepUpDialog
import ch.brickinventoryapp.ui.components.Subpage
import ch.brickinventoryapp.ui.components.UndoMessage
import ch.brickinventoryapp.uishell.auth.NoConfirmation

/**
 * Vouchers — the first entry of the list, because they are needed in the
 * store: one tap away, without having to scroll past them when looking for
 * something else.
 */
@Composable
internal fun VouchersRoute(
    gvm: VoucherViewModel,
    snackbarHostState: SnackbarHostState,
    /** The activity's device lock; revealing and deleting wait for it, then for the server's release (StepUpDialog). */
    guard: StepGuard,
    onBack: () -> Unit,
) {
    val voucherState by gvm.state.collectAsStateWithLifecycle()
    PrivacyShield()
    // Copy the PIN and delete vouchers: no tap through an overlay.
    OverlayGuard()
    // The feedback of a copy runs through the ViewModel's snackbar like every other message.
    val tag = stringResource(R.string.vouchers_title)
    // The list loads as soon as this page observes the state (VoucherViewModel),
    // not when the settings are opened. The plain text only lives as long as the page is in front.
    DisposableEffect(Unit) { onDispose { gvm.leaveVouchers() } }
    androidx.lifecycle.compose.LifecycleEventEffect(androidx.lifecycle.Lifecycle.Event.ON_STOP) { gvm.plaintext.forget() }
    VoucherCopy(voucherState.copyTo, tag) { job ->
        gvm.reportVoucherCopied(job.isNumber)
        gvm.plaintext.copyAcknowledge()
    }
    val stepUp by gvm.stepUp.collectAsStateWithLifecycle()
    stepUp?.let { StepUpDialog(it, onConfirm = gvm::stepUpConfirm, onCancel = gvm::stepUpCancel, onPasskey = gvm::stepUpPasskey) }
    UndoMessage(
        voucherState.deleted,
        stringResource(R.string.vouchers_deleted),
        snackbarHostState,
        onUndo = gvm::restoreVoucher,
        executeOn = { gvm.deletedAcknowledge() }
    )
    VouchersPage(
        voucherState,
        snackbarHostState,
        onBack,
        onBalanceAll = { gvm.balances.queryAll() },
        exportOn = { gvm.steps.openExport() },
        guard = guard
    ) { newValue, onNew ->
        VouchersCard(
            uiState = voucherState,
            actions = object : VoucherCardActions {
                override fun setField(number: String?, pin: String?, amount: String?, currency: String?) =
                    gvm.form.setField(number, pin, amount, currency)
                override fun switchPin(id: Int) = gvm.plaintext.switchPin(id)
                override fun edit(id: Int) = gvm.form.edit(id)
                override fun cancelEdit() = gvm.form.clear()
                override fun save(pdf: android.net.Uri?) = gvm.form.save(pdf?.let { u -> FileRef(u.toString()) })
                override fun delete(id: Int) = gvm.steps.delete(id)
                override fun openPdf(id: Int) = gvm.steps.openPdf(id)
                override fun copy(id: Int, isNumber: Boolean) = gvm.plaintext.copy(id, isNumber)
                override fun queryBalance(id: Int) = gvm.balances.query(id)
                override fun cancelBalanceRun() = gvm.balances.cancelRun()
                override fun reload() = gvm.loadVouchers()
                override fun setRemoveEmpty(on: Boolean) = gvm.setRemoveEmpty(on)
            },
            newValue = newValue,
            onNew = onNew,
            guard = guard,
        )
    }
}

/**
 * Puts [job] on the clipboard. Number and PIN together are money: SecretClipboard marks them sensitive (from
 * Android 13 neither keyboard nor copy preview show them; below, the card shows SecretCopyWarning) and clears
 * them after a minute. [onCopied] acknowledges, so the same job is not copied twice.
 */
@Composable
internal fun VoucherCopy(job: CopyJob?, tag: String, onCopied: (CopyJob) -> Unit) {
    val context = androidx.compose.ui.platform.LocalContext.current
    LaunchedEffect(job) {
        if (job == null) return@LaunchedEffect
        SecretClipboard.copy(context, tag, job.value)
        onCopied(job)
    }
}

/**
 * The vouchers page: „Hinzufügen“ floats as the main action, the balance of all cards
 * and the PDF sit in the bar's menu. Three wide buttons above the list pushed the
 * cards out of view. [card] gets whether the create form is open.
 */
@Composable
public fun VouchersPage(
    uiState: VoucherUiState,
    snackbarHostState: SnackbarHostState,
    onBack: () -> Unit,
    onBalanceAll: () -> Unit,
    exportOn: () -> Unit,
    /** Exporting all vouchers as a PDF waits for the device lock. */
    guard: StepGuard = NoConfirmation,
    card: @Composable (newValue: Boolean, onNew: (Boolean) -> Unit) -> Unit,
) {
    var newValue by rememberSaveable { mutableStateOf(false) }
    Subpage(
        stringResource(R.string.vouchers_title),
        snackbarHostState,
        onBack,
        actions = { VoucherMenu(uiState, onBalanceAll, exportOn, guard) },
        primaryAction = { VoucherAdd { newValue = true } },
    ) { card(newValue) { newValue = it } }
}
