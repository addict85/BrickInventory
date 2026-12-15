package ch.brickinventoryapp.share.ui.viewmodel

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import androidx.navigation.toRoute
import ch.brickinventoryapp.dataapi.share.SharedContent
import ch.brickinventoryapp.dataapi.share.SharedInstruction
import ch.brickinventoryapp.dataapi.share.SharedPdf
import ch.brickinventoryapp.dataapi.share.SharedSetDetail
import ch.brickinventoryapp.model.domain.PriceHistoryView
import ch.brickinventoryapp.model.domain.PurchaseView
import ch.brickinventoryapp.share.ui.ShareTarget
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.StateFlow
import javax.inject.Inject

/** A shared set's detail: the set with its instructions, its price history and its purchases, three answers. */
public data class SharedSetState(
    val detail: Loaded<SharedSetDetail> = Loaded(),
    val history: Loaded<PriceHistoryView> = Loaded(),
    val purchases: Loaded<List<PurchaseView>> = Loaded(),
)

/** One set of a share, fresh from the owner's server each time it opens; nothing of it is kept. */
@HiltViewModel
public class SharedSetViewModel @Inject constructor(
    content: SharedContent,
    saved: SavedStateHandle,
) : ViewModel() {
    private val target = saved.toRoute<ShareTarget.SetDetail>()
    public val id: String = target.id
    public val setNumber: String = target.setNumber

    // A refusal here stands for this set only: the detail says it, the share's page stays as it is.
    private val events = PagerEvents(whole = {}, hidden = {})
    private val detailLoad = GuestSingle(viewModelScope, events) { content.set(target.id, target.setNumber) }
    private val historyLoad = GuestSingle(viewModelScope, events) { content.setPriceHistory(target.id, target.setNumber) }
    private val purchasesLoad = GuestSingle(viewModelScope, events) { content.setPurchases(target.id, target.setNumber) }

    internal val detail: StateFlow<Loaded<SharedSetDetail>> = detailLoad.state
    internal val history: StateFlow<Loaded<PriceHistoryView>> = historyLoad.state
    internal val purchases: StateFlow<Loaded<List<PurchaseView>>> = purchasesLoad.state

    init {
        retry()
    }

    public fun retry() {
        detailLoad.reload()
        historyLoad.reload()
        purchasesLoad.reload()
    }

    /** What the viewer loads for [instruction]: this share's PDF, with the guest session. */
    public fun pdf(instruction: SharedInstruction): SharedPdf =
        SharedPdf(target.id, target.setNumber, instruction.id, instruction.manual)
}

/** The guest route of [this] PDF: the viewer's name for it, as on the web guest page. */
internal fun SharedPdf.address(): String =
    "/api/v2/share/sets/$setNumber/${if (manual) "uploads" else "instructions"}/$instruction"
