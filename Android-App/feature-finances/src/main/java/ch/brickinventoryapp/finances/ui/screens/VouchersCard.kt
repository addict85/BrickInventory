package ch.brickinventoryapp.finances.ui.screens

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.PictureAsPdf
import androidx.compose.material.icons.filled.Redeem
import androidx.compose.material.icons.filled.Sync
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import ch.brickinventoryapp.auth.StepGuard
import ch.brickinventoryapp.finances.ui.BalanceRun
import ch.brickinventoryapp.finances.ui.VoucherUiState
import ch.brickinventoryapp.finances.ui.voucherSum
import ch.brickinventoryapp.model.domain.VoucherView
import ch.brickinventoryapp.model.step.StepAction
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.BoxRow
import ch.brickinventoryapp.ui.components.ErrorHint
import ch.brickinventoryapp.ui.components.HintText
import ch.brickinventoryapp.ui.components.LabelAndValue
import ch.brickinventoryapp.ui.components.SettingsCard
import ch.brickinventoryapp.ui.components.WithTooltip
import ch.brickinventoryapp.ui.sentence
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.ui.util.fmtMoney
import ch.brickinventoryapp.uishell.auth.NoConfirmation
import ch.brickinventoryapp.uishell.auth.SecretCopyWarning
import ch.brickinventoryapp.uistate.Load
import ch.brickinventoryapp.uistate.loading
import ch.brickinventoryapp.uistate.running

/** What the vouchers card can trigger; every action does nothing unless overridden (preview, test). */
@Suppress("TooManyFunctions") // What one screen triggers; the app's UI tests implement it, so a split would add public API to every area.
public interface VoucherCardActions {
    public fun setField(number: String?, pin: String?, amount: String?, currency: String?): Unit = Unit
    public fun switchPin(id: Int): Unit = Unit
    public fun edit(id: Int): Unit = Unit
    public fun cancelEdit(): Unit = Unit
    public fun save(pdf: android.net.Uri?): Unit = Unit
    public fun delete(id: Int): Unit = Unit
    public fun openPdf(id: Int): Unit = Unit

    /** Puts this voucher's number or PIN on the clipboard; needs the plain text. */
    public fun copy(id: Int, isNumber: Boolean): Unit = Unit

    /**
     * Query this card's balance at LEGO and save it. The server allows
     * one query every 30 seconds across all users; the run across all cards therefore
     * paces itself.
     */
    public fun queryBalance(id: Int): Unit = Unit

    /** Stop the running pass. */
    public fun cancelBalanceRun(): Unit = Unit

    /** Fetch the list anew after a load error. */
    public fun reload(): Unit = Unit

    /** The account's switch: the server removes cards at 0.00 after a balance query. */
    public fun setRemoveEmpty(on: Boolean): Unit = Unit
}

/**
 * Vouchers — LEGO gift cards in one's own profile, reachable as simply as possible
 * and as in the web app's profile. A file of its own, so that SettingsScreen.kt
 * stays manageable.
 */
@Composable
public fun VouchersCard(
    uiState: VoucherUiState,
    actions: VoucherCardActions,
    /** Whether the create form is open; its button sits on the page (VouchersPage). */
    newValue: Boolean = false,
    onNew: (Boolean) -> Unit = {},
    /** The device lock before number, PIN, PDF and delete; the route passes the activity's. */
    guard: StepGuard = NoConfirmation,
) {
    // The chosen file lives only in the form — a Uri is a permission of this
    // screen, not a datum of the account. rememberSaveable, because it is a choice made by
    // the person and should survive a rotation; Uri is Parcelable.
    var pdfUri by rememberSaveable { mutableStateOf<android.net.Uri?>(null) }
    val selection = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri -> pdfUri = uri }
    val guarded = protectedStep(guard)
    // The form sits in a sheet, not permanently under the list: on the
    // phone it otherwise got in the way on every visit. Open for creating ([newValue]) or
    // for as long as a voucher is being edited; after a successful save (fields
    // empty) it closes on its own, on a rejection it stays open with the input.
    var sent by rememberSaveable { mutableStateOf(false) }
    // Tied to the fields, not only to saving: a fast server
    // flips true → false without a composition in between.
    LaunchedEffect(sent, uiState.save.running, uiState.number, uiState.edited) {
        if (sent && !uiState.save.running) {
            sent = false
            if (uiState.number.isEmpty() && uiState.edited == null) onNew(false)
        }
    }
    // Without a header: the card stands alone on its page, whose bar already names „Gutscheine“.
    SettingsCard(title = null, icon = Icons.Default.Redeem) {
        BoxWithConstraints {
            // From tablet width on, two cards side by side: a voucher card over 1000 dp
            // pulled number and menu far apart.
            val wide = maxWidth >= 720.dp
            Column(verticalArrangement = Arrangement.spacedBy(Spacing.small)) {
                // Adding floats as the main action above the page, balance and PDF sit in the bar's
                // menu (VoucherMenu): three wide buttons stacked pushed the cards
                // out of view. The balance query's progress stays here: with a query
                // every 30 seconds, four cards take a good minute and a half.
                uiState.balanceRun?.let { BalanceRunRow(it, actions::cancelBalanceRun) }
                EmptyOrError(uiState, actions::reload, onAdd = { onNew(true) })

                val card: @Composable (VoucherView, Modifier) -> Unit = { g, m ->
                    GuardedVoucherCard(g, uiState, actions, guarded, m)
                }
                VoucherRaster(uiState.vouchers, wide, card)
                if (uiState.vouchers.isNotEmpty()) SecretCopyWarning()

                // The sum — only for a SINGLE currency (voucherSum).
                val sum = voucherSum(uiState.vouchers)
                if (sum != null) {
                    HorizontalDivider(Modifier.padding(vertical = Spacing.small))
                    LabelAndValue(
                        stringResource(R.string.vouchers_total),
                        fmtMoney(sum.first.toDouble(), sum.second),
                        valueWeight = FontWeight.Bold
                    )
                }
                // Like the web app: under the list, only where there are cards to query.
                if (uiState.vouchers.isNotEmpty() && !uiState.balanceLookupOff) {
                    BoxRow(
                        stringResource(R.string.vouchers_remove_empty),
                        uiState.removeEmpty,
                        actions::setRemoveEmpty,
                        hint = stringResource(R.string.vouchers_remove_empty_hint)
                    )
                }
            }
        }
    }

    if (newValue || uiState.edited != null) {
        VoucherFormSheet(
            uiState = uiState,
            pdfSelected = pdfUri != null,
            onField = actions::setField,
            onChoosePdf = { selection.launch(arrayOf("application/pdf")) },
            onSave = {
                sent = true
                actions.save(pdfUri)
                pdfUri = null
            },
            onClose = {
                onNew(false)
                pdfUri = null
                if (uiState.edited != null) actions.cancelEdit()
            },
        )
    }
}

/** One card; its secrets open only behind the step guard ([protectedStep]). */
@Composable
private fun GuardedVoucherCard(
    g: VoucherView,
    uiState: VoucherUiState,
    actions: VoucherCardActions,
    guarded: (() -> Unit) -> Unit,
    modifier: Modifier = Modifier,
) {
    VoucherCard(
        g = g,
        pinVisible = g.id in uiState.pinVisible,
        events = VoucherEvents(
            // Hiding needs no confirmation, revealing does.
            switchPin = {
                if (g.id in uiState.pinVisible) actions.switchPin(g.id) else guarded { actions.switchPin(g.id) }
            },
            edit = { guarded { actions.edit(g.id) } },
            delete = { guarded { actions.delete(g.id) } },
            openPdf = { guarded { actions.openPdf(g.id) } },
            copy = { isNumber -> guarded { actions.copy(g.id, isNumber) } },
            queryBalance = { actions.queryBalance(g.id) },
        ),
        plaintext = uiState.plaintext[g.id],
        balanceRunning = uiState.balanceRunning == g.id,
        balanceLookupOff = uiState.balanceLookupOff,
        modifier = modifier,
    )
}

/** Number and PIN, the PDFs and delete: only after the device lock (step guard). */
@Composable
private fun protectedStep(protection: StepGuard): (() -> Unit) -> Unit {
    val reason = stringResource(R.string.step_voucher)
    return { step -> protection.confirm(reason, StepAction.VOUCHER, step) }
}

/** The cards one below the other; from tablet width ([wide]) two of equal height side by side. */
@Composable
private fun VoucherRaster(
    vouchers: List<VoucherView>,
    wide: Boolean,
    card: @Composable (VoucherView, Modifier) -> Unit,
) {
    if (!wide) {
        vouchers.forEach { card(it, Modifier.fillMaxWidth()) }
        return
    }
    vouchers.chunked(2).forEach { pair ->
        Row(Modifier.height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(Spacing.small)) {
            pair.forEach { card(it, Modifier.weight(1f).fillMaxHeight()) }
            if (pair.size == 1) Spacer(Modifier.weight(1f))
        }
    }
}

/**
 * How far the balance query for all cards has got, with cancel: with one query every
 * 30 seconds, four cards take a good minute and a half.
 */
@Composable
private fun BalanceRunRow(balanceRun: BalanceRun, onCancel: () -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.small)) {
        CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
        Text(
            if (balanceRun.waitSeconds > 0) {
                stringResource(R.string.vouchers_balance_wait, balanceRun.waitSeconds.toString(), balanceRun.number)
            } else {
                stringResource(
                    R.string.vouchers_balance_progress,
                    (balanceRun.done + 1).toString(),
                    balanceRun.total.toString(),
                    balanceRun.number
                )
            },
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.weight(1f),
        )
        TextButton(onClick = onCancel) { Text(stringResource(R.string.common_cancel)) }
    }
}

/**
 * Without vouchers: the load error with its class's advice and a retry, otherwise the
 * empty state like every list (icon, title, what the page is for) and its one step.
 */
@Composable
private fun EmptyOrError(uiState: VoucherUiState, onAgain: () -> Unit, onAdd: () -> Unit) {
    if (uiState.vouchers.isNotEmpty() || uiState.fetch.loading) return
    val error = uiState.fetch as? Load.Failure
    if (error != null) {
        ErrorHint(error.message.sentence(), onAgain, error.kind, error.action)
    } else {
        Column(
            Modifier.fillMaxWidth().padding(vertical = Spacing.medium),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(Spacing.small)
        ) {
            HintText(
                Icons.Default.Redeem,
                stringResource(R.string.vouchers_empty),
                stringResource(if (uiState.balanceLookupOff) R.string.vouchers_empty_hint_no_query else R.string.vouchers_empty_hint)
            )
            // One primary step, worded as on the web page and in the other empty lists.
            Button(onClick = onAdd) { Text(stringResource(R.string.vouchers_add)) }
        }
    }
}

/**
 * The page's main action: add a voucher. The version with content, not the one with
 * `text`/`icon`: that one takes the text from the semantics, which would read out only „Schaltfläche“.
 */
@Composable
internal fun VoucherAdd(onClick: () -> Unit) {
    ExtendedFloatingActionButton(onClick = onClick) {
        Icon(Icons.Default.Add, null)
        Spacer(Modifier.width(Spacing.medium))
        Text(stringResource(R.string.vouchers_add))
    }
}

/**
 * What applies to all vouchers, in the bar's menu: query the balance of all cards
 * (one after another) and all of them as ONE PDF in the viewer. Both rare, so
 * not as a button above the list.
 */
@Composable
internal fun VoucherMenu(uiState: VoucherUiState, onBalanceAll: () -> Unit, onExport: () -> Unit, guard: StepGuard) {
    var open by rememberSaveable { mutableStateOf(false) }
    val guarded = protectedStep(guard)
    val description = stringResource(R.string.vouchers_menu_cd)
    Box {
        WithTooltip(description) {
            IconButton(onClick = { open = true }) { Icon(Icons.Default.MoreVert, description) }
        }
        DropdownMenu(open, { open = false }) {
            if (!uiState.balanceLookupOff) {
                DropdownMenuItem(
                    text = { Text(stringResource(R.string.vouchers_balance_all)) },
                    leadingIcon = { Icon(Icons.Default.Sync, null) },
                    // A balance can only be queried with a PIN; if a query is already running, it waits.
                    enabled = uiState.balanceRun == null && uiState.vouchers.any { !it.pin.isNullOrBlank() },
                    onClick = {
                        open = false
                        onBalanceAll()
                    },
                )
            }
            DropdownMenuItem(
                text = { Text(stringResource(R.string.vouchers_export)) },
                leadingIcon = { Icon(Icons.Default.PictureAsPdf, null) },
                // Without vouchers out: the server answered with 404, a viewer with
                // an error message would be the most roundabout way to say „du hast noch keine“.
                enabled = uiState.vouchers.isNotEmpty(),
                onClick = {
                    open = false
                    guarded(onExport)
                },
            )
        }
    }
}
