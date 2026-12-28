package ch.brickinventoryapp.collection.ui.screens

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.ItemKind
import ch.brickinventoryapp.model.domain.MemberView
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.PurchaseSumsView
import ch.brickinventoryapp.model.domain.PurchaseView
import ch.brickinventoryapp.model.domain.WITHOUT_COLOR
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.purchases.ManualItemDetailUiState
import ch.brickinventoryapp.state.purchases.PurchasesActions
import ch.brickinventoryapp.state.purchases.PurchasesViewModel
import ch.brickinventoryapp.state.session.AppUiState
import ch.brickinventoryapp.state.ui.ScopeUiState
import ch.brickinventoryapp.ui.components.DetailTopAppBar
import ch.brickinventoryapp.ui.components.MessageHost
import ch.brickinventoryapp.ui.components.PrivacyShield
import ch.brickinventoryapp.ui.components.UndoMessage
import ch.brickinventoryapp.ui.components.rememberMessages
import ch.brickinventoryapp.ui.theme.ReadingWidth
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.ui.theme.centeredUntil
import ch.brickinventoryapp.ui.util.fmtDay
import ch.brickinventoryapp.ui.util.fmtMoney
import ch.brickinventoryapp.uiinventory.ui.OwnerPicker
import ch.brickinventoryapp.uistate.loading
import java.time.Instant

/**
 * Its own screen for purchase-price management — analogous to the web app's acq-modal, for sets, parts and
 * minifigures. The editable rows live in this file (AcquisitionManagementRow further below).
 */
@Composable
public fun AcquisitionManagementRoute(
    vm: PurchasesViewModel,
    type: ItemKind,
    id: String,
    colorId: Int = WITHOUT_COLOR,
    title: String,
    onBack: () -> Unit
) {
    val state by vm.state.collectAsStateWithLifecycle()
    val glance by vm.viewport.collectAsStateWithLifecycle()
    val manualDetailState by remember(type, id, colorId) { vm.purchasesOf(type, id, colorId) }.collectAsStateWithLifecycle()
    val gone = vm.markedPurchase.value.collectAsStateWithLifecycle().value
    val message = rememberMessages()
    UndoMessage(gone, stringResource(R.string.acq_deleted), message, vm.markedPurchase::undo, vm.markedPurchase::execute)
    AcquisitionManagementScreen(
        PurchasesState(state, glance, manualDetailState, gone?.purchaseId),
        vm,
        type,
        id,
        colorId,
        title,
        onBack,
        message
    )
}

/** What purchase management shows: one state for sets, parts and figures. */
internal data class PurchasesState(
    val state: AppUiState,
    val glance: ScopeUiState,
    val manualDetailState: ManualItemDetailUiState,
    /** The purchase whose deletion currently offers "Undo"; it's already missing from the list. */
    val markedPurchaseId: Int? = null,
)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun AcquisitionManagementScreen(
    uiState: PurchasesState,
    actions: PurchasesActions,
    type: ItemKind,
    id: String,             // setNumber / partNumber / figNumber
    colorId: Int = WITHOUT_COLOR,
    title: String,
    onBack: () -> Unit,
    message: SnackbarHostState = rememberMessages(),
) {
    // Every purchase with its price: no screenshot or recording, like the finances tab.
    PrivacyShield()
    val manualDetailState = uiState.manualDetailState
    val acquisitions = manualDetailState.acquisitions.filterNot { it.id == uiState.markedPurchaseId }
    // Feedback after an owner change — the server says whether and what
    // moved along.
    var moveMessage by remember { mutableStateOf<String?>(null) }
    val item = PurchaseItem(type, id, colorId)

    Scaffold(
        snackbarHost = { MessageHost(message) },
        topBar = {
            // What the page is for comes first; which set or part it belongs to stands below it.
            DetailTopAppBar(stringResource(R.string.detail_edit_prices), onBack, subtitle = title, close = false)
        }
    ) { innerPadding ->
        if (acquisitions.isEmpty()) {
            Box(Modifier.fillMaxSize().padding(innerPadding), Alignment.Center) {
                if (manualDetailState.purchasesFetch.loading) {
                    CircularProgressIndicator()
                } else {
                    Text("—", color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
            return@Scaffold
        }
        val onMoved = rememberMoveMessage { moveMessage = it }

        // Centered at form width on the tablet, like settings: above 1200 dp
        // quantity and price in one row sat too far apart to read together.
        LazyColumn(
            Modifier.fillMaxSize().padding(innerPadding).centeredUntil(ReadingWidth.form),
            contentPadding = PaddingValues(Spacing.large),
            verticalArrangement = Arrangement.spacedBy(Spacing.medium)
        ) {
            // No column headers: quantity and price sit side by side, the condition below;
            // headers over three columns matched none of the rows. Every field carries its own
            // label.
            item(key = "autosave") {
                Text(
                    stringResource(R.string.acq_autosave),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
            moveMessage?.let { msg ->
                item(key = "move-message") {
                    Text(
                        msg,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(vertical = Spacing.tiny)
                    )
                }
            }

            items(acquisitions, key = { it.id }) { acq ->
                AcquisitionManagementRow(
                    acquisition = acq,
                    onSave = { price, cond, qty, date -> item.save(actions, acq.id, price, cond, qty, date) },
                    onDelete = { actions.markPurchaseForDeletion(type, id, colorId, acq.id) }
                )
                AcquisitionOwner(acq, uiState.glance.householdMembers, item, actions, onMoved)
                HorizontalDivider()
            }

            // The total comes from the server and still counts a pending purchase.
            if (acquisitions.size > 1 && uiState.markedPurchaseId == null) {
                item(key = "totals") { AcquisitionTotals(manualDetailState.acquisitionTotals, uiState.state.currency) }
            }
        }
    }
}

/** The set, part or figure whose purchases are managed; the server addresses sets apart from the rest. */
private class PurchaseItem(val type: ItemKind, val id: String, val colorId: Int) {
    fun reload(actions: PurchasesActions) {
        if (type == ItemKind.SET) {
            actions.loadAcquisitions(id)
        } else {
            actions.loadManualAcquisitions(type, id, colorId)
        }
    }

    fun save(actions: PurchasesActions, acquisitionId: Int, price: Money?, cond: Condition?, qty: Int?, date: String?) {
        when (type) {
            ItemKind.SET  -> actions.updateAcquisition(id, acquisitionId, price, cond, qty, date)
            else   -> actions.updateManualAcquisition(type, id, colorId, acquisitionId, price, cond, qty, date)
        }
        // Reload after save to reflect server-side changes (e.g. market price fill);
        // the ViewModel already reloads date changes on its own.
        if (price == null && date == null) reload(actions)
    }
}

/**
 * The message after an owner change, from the real numbers of the response. Not
 * `LocalContext.current.getString`: a grabbed context delivers stale values after a
 * config change (Lint: LocalContextGetResourceValueCall); LocalResources is the config-aware form.
 */
@Composable
private fun rememberMoveMessage(show: (String) -> Unit): (err: String?, parts: Int, figures: Int) -> Unit {
    val res = LocalResources.current
    return { err, parts, figures ->
        // The numbers come from the response, otherwise the message said "0
        // parts" even when hundreds move. Two numbers, two
        // matches: a <plurals> only matches one,
        // hence two fragments in one frame.
        show(
            err ?: res.getString(
                R.string.household_move_ok,
                res.getQuantityString(R.plurals.household_move_parts, parts, parts),
                res.getQuantityString(R.plurals.household_move_minifigs, figures, figures)
            )
        )
    }
}

/**
 * Owner of this row. The purchase price is the level at which a copy exists: three entries
 * are three purchases, which can belong to different children. For sets, manual
 * parts and minifigures — the only way to move inventory between accounts.
 */
@Composable
private fun AcquisitionOwner(
    acq: PurchaseView,
    members: List<MemberView>,
    item: PurchaseItem,
    actions: PurchasesActions,
    onMoved: (err: String?, parts: Int, figures: Int) -> Unit,
) {
    if (members.size <= 1) return
    OwnerPicker(
        members = members,
        selected = acq.ownerUserId ?: members.firstOrNull { it.isSelf }?.id,
        onSelect = { target ->
            // acq.ownerUserId only for comparison — the
            // server determines the sender from the row.
            if (target != acq.ownerUserId) {
                actions.changeAcquisitionOwner(
                    item.type,
                    item.id,
                    item.colorId,
                    acq.id,
                    target
                ) { err, parts, figures ->
                    // After the switch the list no longer matches:
                    // the row now belongs to the other account.
                    item.reload(actions)
                    onMoved(err, parts, figures)
                }
            }
        },
        modifier = Modifier.padding(top = Spacing.tiny)
    )
}

/** Total quantity and amount below several purchases; null means "no purchase price recorded". */
@Composable
private fun AcquisitionTotals(totals: PurchaseSumsView, currency: CurrencyCode) {
    Row(
        Modifier.fillMaxWidth().padding(top = Spacing.tiny),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(
            stringResource(R.string.acq_total_quantity, totals.quantity),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        // null means "no purchase price recorded" — the server makes
        // that distinction, not this view.
        totals.amount?.let {
            Text(
                fmtMoney(it, currency),
                fontWeight = FontWeight.Bold,
                color = MaterialTheme.colorScheme.onSurface
            )
        }
    }
}

/**
 * The purchase date with a visible label, as a button at full tap size: a bare
 * date in small type was hard to hit and gave away neither what it was nor
 * that tapping changes it. The form follows the app language like every date (fmtDay).
 */
@Composable
internal fun PurchaseDate(createdAt: Instant?, empty: String = "—", onChange: () -> Unit) {
    Row(
        // heightIn instead of minimumInteractiveComponentSize: that only enlarges the tap area around the
        // button, the button surface itself stayed 44 dp (PurchaseDateTest).
        Modifier
            .heightIn(min = 48.dp)
            .clickable(onClickLabel = stringResource(R.string.acq_purchase_date_edit), role = Role.Button, onClick = onChange)
            .padding(vertical = Spacing.tiny),
        horizontalArrangement = Arrangement.spacedBy(Spacing.small),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            stringResource(R.string.acq_bought_at),
            style = MaterialTheme.typography.labelMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        Text(
            fmtDay(createdAt) ?: empty,
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.primary,
            fontWeight = FontWeight.SemiBold
        )
    }
}
