package ch.brickinventoryapp.share.ui.viewmodel

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import androidx.navigation.toRoute
import ch.brickinventoryapp.dataapi.share.SharedContent
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.share.ui.ShareTarget
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject

/** One set of the owner's wishlist as a page of its own (phone). */
@HiltViewModel
public class SharedWantedViewModel @Inject constructor(content: SharedContent, saved: SavedStateHandle) : ViewModel() {
    private val target = saved.toRoute<ShareTarget.WantedDetail>()
    public val condition: Condition = Condition.from(target.condition) ?: Condition.NEW
    public val loads: WantedLoads = WantedLoads(viewModelScope, content, target.id, target.setNumber)
}
