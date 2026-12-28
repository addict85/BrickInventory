package ch.brickinventoryapp.catalog.ui.viewmodel

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import androidx.navigation.toRoute
import ch.brickinventoryapp.catalog.ui.CatalogTarget
import ch.brickinventoryapp.dataapi.catalog.CatalogRepository
import ch.brickinventoryapp.model.domain.CatalogDetailView
import ch.brickinventoryapp.model.domain.WantedItemView
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.ui.loadError
import ch.brickinventoryapp.state.ui.viewmodel.Requests
import ch.brickinventoryapp.state.ui.viewmodel.WHILE_SHOWN
import ch.brickinventoryapp.uistate.ErrorClass
import ch.brickinventoryapp.uistate.Load
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.merge
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * One catalog set: the route in the [SavedStateHandle] names it, observing the state fetches it,
 * [retry] fetches it anew. Its own ViewModel per destination, so a second detail on the back stack
 * never shows the first one's set.
 */
@OptIn(ExperimentalCoroutinesApi::class)
@HiltViewModel
internal class CatalogDetailViewModel @Inject constructor(
    private val catalog: CatalogRepository,
    private val tracking: WantedTracking,
    saved: SavedStateHandle,
) : ViewModel() {

    val setNumber: String = saved.toRoute<CatalogTarget.CatalogDetail>().setNumber

    private val again = Requests()

    /** Added here since the last fetch: the next fetch brings the server's count, which includes it. */
    private val captured = MutableStateFlow(0)

    val detail: StateFlow<Load<CatalogDetailView>> =
        merge(flowOf(Unit), again).flatMapLatest { fetched() }
            .combine(captured) { d, n -> if (d is Load.Data && n > 0) Load.Data(d.value.ownedPlus(n)) else d }
            .stateIn(viewModelScope, WHILE_SHOWN, Load.Loading)

    /** The watchlist item for this set, from the watchlist store. */
    val wanted: StateFlow<WantedItemView?> = tracking.item(setNumber).stateIn(viewModelScope, WHILE_SHOWN, null)

    private fun fetched() = flow {
        emit(Load.Loading)
        // Silent: the watchlist only has to reach the store so [wanted] knows the item.
        viewModelScope.launch { tracking.refresh() }
        captured.value = 0
        emit(
            when (val r = catalog.getCatalogSetDetail(setNumber)) {
                is Outcome.Success -> r.data?.let { Load.Data(it) }
                    ?: Load.Failure(ErrorClass.UNKNOWN, Message.Resource(R.string.err_set_not_found))
                is Outcome.Failure -> loadError(r)
            },
        )
    }

    fun retry() = again.request()

    /** Shows „I own this“ right away; the list marks its tile through its own ViewModel. */
    fun markCaptured(quantity: Int) = captured.update { it + quantity }
}

private fun CatalogDetailView.ownedPlus(n: Int) = copy(owned = true, ownedQuantity = ownedQuantity + n)
