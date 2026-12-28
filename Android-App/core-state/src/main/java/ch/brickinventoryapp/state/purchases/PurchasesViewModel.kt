package ch.brickinventoryapp.state.purchases

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import ch.brickinventoryapp.dataapi.account.AcquisitionsRepository
import ch.brickinventoryapp.dataapi.finances.PriceHistoryRepository
import ch.brickinventoryapp.dataapi.parts.MinifigsRepository
import ch.brickinventoryapp.dataapi.parts.PartsRepository
import ch.brickinventoryapp.dataapi.stock.StockReconciliation
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.ItemKind
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.NO_COLOR
import ch.brickinventoryapp.model.domain.PurchaseCorrection
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.model.util.catchUnlessCancelled
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.session.AppUiState
import ch.brickinventoryapp.state.session.Session
import ch.brickinventoryapp.state.ui.loadError
import ch.brickinventoryapp.state.ui.viewmodel.AreaContext
import ch.brickinventoryapp.state.ui.viewmodel.DeletionMark
import ch.brickinventoryapp.state.ui.viewmodel.FilterChoice
import ch.brickinventoryapp.state.ui.viewmodel.Messages
import ch.brickinventoryapp.state.ui.viewmodel.WHILE_SHOWN
import ch.brickinventoryapp.state.ui.viewmodel.pendingInput
import ch.brickinventoryapp.state.ui.viewmodel.refreshingOn
import ch.brickinventoryapp.uistate.Load
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.time.LocalDate
import javax.inject.Inject

/**
 * The purchases of an entry — set, manual part or manual figure: purchase prices, quantities, dates, owners,
 * plus price history and storage location of manual entries. Serves the detail view of manual entries and the
 * management of purchases.
 */
@HiltViewModel
public class PurchasesViewModel @Inject constructor(
    area: AreaContext,
    private val changes: StockReconciliation,
    private val household: AcquisitionsRepository,
    private val finances: PriceHistoryRepository,
    private val parts: PartsRepository,
    private val figures: MinifigsRepository,
) : ViewModel(), FilterChoice by area.filter, PurchasesActions {
    private val session: Session = area.session
    private val filter: FilterChoice = area.filter
    private val messages: Messages = area.messages
    private val writes = area.writes

    public val state: StateFlow<AppUiState> = session.state

    init {
        // If the inventory changes in the store, the entry's purchases and totals may no longer be correct.
        viewModelScope.launch { changes.inventoryChanged().collect { loadNew() } }
    }

    private val _manualDetailState = MutableStateFlow(ManualItemDetailUiState())
    public val manualDetailState: StateFlow<ManualItemDetailUiState> = _manualDetailState.asStateFlow()

    /** An entry's purchases, as its page reads them: whoever shows them loads them. */
    public fun purchasesOf(type: ItemKind, id: String, colorId: Int): StateFlow<ManualItemDetailUiState> =
        manualDetailState.refreshingOn(flowOf(Unit)) {
            if (type == ItemKind.SET) loadAcquisitions(id) else loadManualAcquisitions(type, id, colorId)
        }.stateIn(viewModelScope, WHILE_SHOWN, manualDetailState.value)

    private val storageInput = pendingInput(writes)

    // ── Loading ────────────────────────────────────────────────────────────────

    override fun loadAcquisitions(setNumber: String): Unit = load(ItemKind.SET, setNumber, NO_COLOR)

    /** Purchases and price history of a manual part or figure. */
    override fun loadManualAcquisitions(type: ItemKind, id: String, colorId: Int) {
        load(type, id, colorId)
        loadManualPriceHistory(type, id, colorId)
    }

    private fun load(type: ItemKind, id: String, colorId: Int) {
        viewModelScope.launch {
            _manualDetailState.update {
                // Another entry's history must not stay on screen.
                val equal = it.itemId == id && it.colorId == colorId && it.itemType == type
                it.copy(
                    purchasesFetch = Load.Loading,
                    itemType = type,
                    itemId = id,
                    colorId = colorId,
                    priceHistory = if (equal) it.priceHistory else null
                )
            }
            val r = when (type) {
                ItemKind.SET -> household.getAcquisitions(id)
                ItemKind.FIG -> household.getFigAcquisitions(id)
                else  -> household.getPartAcquisitions(id, colorId)
            }
            when (r) {
                is Outcome.Success -> _manualDetailState.update {
                    it.copy(acquisitions = r.data.purchases, acquisitionTotals = r.data.sums, purchasesFetch = Load.Data(Unit))
                }
                is Outcome.Failure -> _manualDetailState.update { it.copy(purchasesFetch = loadError(r)) }
            }
        }
    }

    public fun loadManualPriceHistory(type: ItemKind, id: String, colorId: Int = NO_COLOR) {
        viewModelScope.launch {
            _manualDetailState.update { it.copy(historyFetch = Load.Loading) }
            val r = if (type == ItemKind.FIG) finances.getFigPriceHistory(id) else finances.getPartPriceHistory(id, colorId)
            when (r) {
                is Outcome.Success -> _manualDetailState.update { it.copy(priceHistory = r.data, historyFetch = Load.Data(Unit)) }
                is Outcome.Failure -> _manualDetailState.update { it.copy(historyFetch = loadError(r)) }
            }
        }
    }

    private fun loadNew() {
        val st = _manualDetailState.value
        val kind = st.itemType ?: return
        if (st.itemId.isBlank()) return
        load(kind, st.itemId, st.colorId)
    }

    // ── Changing ───────────────────────────────────────────────────────────────

    override fun updateAcquisition(
        setNumber: String,
        acquisitionId: Int,
        purchasePrice: Money?,
        condition: Condition?,
        quantity: Int?,
        date: String?
    ) {
        writes.launch {
            when (val r = household.updateAcquisition(setNumber, acquisitionId, purchasePrice, condition, quantity, date)) {
                is Outcome.Success -> setChanged(r.data.summary)
                is Outcome.Failure -> {
                    messages.show(messages.messageForSnackbar(r))
                    // A rejected date change would otherwise stay in the field.
                    if (date != null) loadAcquisitions(setNumber)
                }
            }
        }
    }

    override fun deleteAcquisition(setNumber: String, acquisitionId: Int) {
        writes.launch { deleteSetPurchase(setNumber, acquisitionId) }
    }

    private suspend fun deleteSetPurchase(setNumber: String, acquisitionId: Int) {
        when (val r = household.deleteAcquisition(setNumber, acquisitionId)) {
            is Outcome.Success -> setChanged(r.data.summary)
            is Outcome.Failure -> messages.show(messages.messageForSnackbar(r)?.let { messages.text(R.string.vm_error, it) })
        }
    }

    /** A purchase that is only deleted once the snackbar ends without „undo“. */
    public data class MarkedPurchase(val type: ItemKind, val id: String, val colorId: Int, val purchaseId: Int)

    public val markedPurchase: DeletionMark<PurchasesViewModel.MarkedPurchase> = DeletionMark<MarkedPurchase>(viewModelScope) { v ->
        if (v.type == ItemKind.SET) deleteSetPurchase(v.id, v.purchaseId) else deleteManualPurchase(v.type, v.id, v.colorId, v.purchaseId)
    }

    override fun markPurchaseForDeletion(type: ItemKind, id: String, colorId: Int, acquisitionId: Int): Unit =
        markedPurchase.mark(MarkedPurchase(type, id, colorId, acquisitionId))

    /** If the store has already taken over the set's new total, the tile follows; otherwise the state is fetched. */
    private suspend fun setChanged(adopted: Boolean) {
        if (!adopted) {
            loadNew()
            changes.sets()
        }
    }

    /** For manual entries the server sends no summary; the store fetches the state. */
    private suspend fun manualNew(type: ItemKind) {
        if (type == ItemKind.FIG) changes.figures() else changes.parts()
    }

    override fun updateManualAcquisition(
        type: ItemKind,
        id: String,
        colorId: Int,
        acquisitionId: Int,
        unitPrice: Money?,
        condition: Condition?,
        quantity: Int?,
        date: String?,
    ) {
        writes.launch {
            val day = date?.let { catchUnlessCancelled { LocalDate.parse(it.take(10)) }.getOrNull() }
            val req = PurchaseCorrection(price = unitPrice, condition = condition, quantity = quantity, date = day)
            val r = if (type == ItemKind.FIG) {
                household.updateFigAcquisition(id, acquisitionId, req)
            } else {
                household.updatePartAcquisition(id, colorId, acquisitionId, req)
            }
            if (r is Outcome.Success) {
                manualNew(type)
            } else if (r is Outcome.Failure) {
                messages.show(messages.messageForSnackbar(r))
                if (date != null) loadNew()
            }
        }
    }

    override fun deleteManualAcquisition(type: ItemKind, id: String, colorId: Int, acquisitionId: Int) {
        writes.launch { deleteManualPurchase(type, id, colorId, acquisitionId) }
    }

    private suspend fun deleteManualPurchase(type: ItemKind, id: String, colorId: Int, acquisitionId: Int) {
        val r = if (type == ItemKind.FIG) {
            household.deleteFigAcquisition(id, acquisitionId)
        } else {
            household.deletePartAcquisition(id, colorId, acquisitionId)
        }
        when (r) {
            is Outcome.Success -> manualNew(type)
            is Outcome.Failure -> messages.show(messages.messageForSnackbar(r))
        }
    }

    /**
     * Change the owner of ONE purchase-price row — the only way to move
     * inventory between accounts. [onDone] gets an error or null and
     * the parts and figures reported by the server as moved along, only while the page is still there.
     */
    override fun changeAcquisitionOwner(
        type: ItemKind,
        id: String,
        colorId: Int,
        acquisitionId: Int,
        toUserId: Int,
        onDone: (String?, Int, Int) -> Unit,
    ) {
        writes.launch {
            val req = PurchaseCorrection(owner = toUserId)
            val r = when (type) {
                ItemKind.SET -> household.updateAcquisition(id, acquisitionId, ownerUserId = toUserId)
                ItemKind.FIG -> household.updateFigAcquisition(id, acquisitionId, req)
                else  -> household.updatePartAcquisition(id, colorId, acquisitionId, req)
            }
            when (r) {
                is Outcome.Success -> {
                    if (viewModelScope.isActive) onDone(null, r.data.parts, r.data.figures)
                    // Parts and figures moved along: only the server knows the state of all three lists.
                    changes.sets()
                    changes.parts()
                    changes.figures()
                }
                is Outcome.Failure ->
                    if (viewModelScope.isActive) onDone(messages.message(r), 0, 0) else messages.show(messages.messageForSnackbar(r))
            }
        }
    }

    /** Storage location of a manual entry, debounced like for the set. */
    override fun setManualLocation(type: ItemKind, id: String, color: Int, location: String) {
        storageInput.set(Triple(type, id, color)) {
            val r = if (type == ItemKind.FIG) figures.setFigStorage(id, location) else parts.setPartStorage(id, color, location)
            when (r) {
                is Outcome.Success -> filter.ownLocationsNew()
                is Outcome.Failure -> messages.show(messages.messageForSnackbar(r))
            }
        }
    }
}
