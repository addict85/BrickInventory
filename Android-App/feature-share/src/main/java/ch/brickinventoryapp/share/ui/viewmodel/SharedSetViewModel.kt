package ch.brickinventoryapp.share.ui.viewmodel

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import androidx.navigation.toRoute
import ch.brickinventoryapp.dataapi.share.SharedContent
import ch.brickinventoryapp.dataapi.share.SharedPdf
import ch.brickinventoryapp.dataapi.share.SharedSetDetail
import ch.brickinventoryapp.model.domain.PriceHistoryView
import ch.brickinventoryapp.model.domain.PurchaseView
import ch.brickinventoryapp.share.ui.ShareTarget
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject

/** A shared set's detail: the set with its instructions, its price history and its purchases, three answers. */
public data class SharedSetState(
    val detail: Loaded<SharedSetDetail> = Loaded(),
    val history: Loaded<PriceHistoryView> = Loaded(),
    val purchases: Loaded<List<PurchaseView>> = Loaded(),
)

/** One set of a share as a page of its own (phone), fresh from the owner's server each time it opens. */
@HiltViewModel
public class SharedSetViewModel @Inject constructor(content: SharedContent, saved: SavedStateHandle) : ViewModel() {
    private val target = saved.toRoute<ShareTarget.SetDetail>()
    public val loads: SetDetailLoads = SetDetailLoads(viewModelScope, content, target.id, target.setNumber)
}

/** The guest route of [this] PDF: the viewer's name for it, as on the web guest page. */
internal fun SharedPdf.address(): String =
    "/api/v2/share/sets/$setNumber/${if (manual) "uploads" else "instructions"}/$instruction"
