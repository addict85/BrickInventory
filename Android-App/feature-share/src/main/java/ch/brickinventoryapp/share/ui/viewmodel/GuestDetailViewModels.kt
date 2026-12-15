package ch.brickinventoryapp.share.ui.viewmodel

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import androidx.navigation.toRoute
import ch.brickinventoryapp.dataapi.share.SharedContent
import ch.brickinventoryapp.dataapi.share.SharedWantedDetail
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.UsageView
import ch.brickinventoryapp.share.ui.ShareTarget
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.StateFlow
import javax.inject.Inject

/** A part or minifigure of a share and the owner's sets that hold it, as the owner's detail sheet shows it. */
@HiltViewModel
public class SharedComponentViewModel @Inject constructor(content: SharedContent, saved: SavedStateHandle) : ViewModel() {
    private val target = saved.toRoute<ShareTarget.ComponentDetail>()
    public val id: String = target.id
    public val number: String = target.number

    /** Null for a minifigure: a figure has no colour. */
    public val colorId: Int? = target.colorId

    private val load = GuestSingle(viewModelScope, PagerEvents(whole = {}, hidden = {})) {
        if (colorId == null) content.minifig(target.id, target.number) else content.part(target.id, target.number, colorId)
    }
    internal val usage: StateFlow<Loaded<UsageView>> = load.state

    init {
        load.reload()
    }

    public fun retry(): Unit = load.reload()
}

/** One set of the owner's wishlist with its entries, price history and the catalog's facts. */
@HiltViewModel
public class SharedWantedViewModel @Inject constructor(content: SharedContent, saved: SavedStateHandle) : ViewModel() {
    private val target = saved.toRoute<ShareTarget.WantedDetail>()
    public val id: String = target.id
    public val setNumber: String = target.setNumber
    public val condition: Condition = Condition.from(target.condition) ?: Condition.NEW

    private val load = GuestSingle(viewModelScope, PagerEvents(whole = {}, hidden = {})) { content.wantedItem(target.id, target.setNumber) }
    internal val detail: StateFlow<Loaded<SharedWantedDetail>> = load.state

    init {
        load.reload()
    }

    public fun retry(): Unit = load.reload()
}
