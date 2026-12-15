package ch.brickinventoryapp.share.ui.viewmodel

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import androidx.navigation.toRoute
import ch.brickinventoryapp.dataapi.share.ReceivedShare
import ch.brickinventoryapp.dataapi.share.ShareRepository
import ch.brickinventoryapp.dataapi.share.ShareResult
import ch.brickinventoryapp.dataapi.share.SharedContent
import ch.brickinventoryapp.dataapi.share.SharedView
import ch.brickinventoryapp.share.ui.ShareTarget
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/** The fixed order of the areas, as the owner's bar and collection switcher have them. */
private val ORDER = listOf(SharedView.SETS, SharedView.PARTS, SharedView.MINIFIGS, SharedView.WANTED, SharedView.FINANCES)

/**
 * A share as a whole. [views]: what the server still shares, in the owner's order; [view] the open area.
 * [problem] stands for the whole share (ended, session gone, certificate) and replaces every area.
 */
public data class ShareUiState(
    val share: ReceivedShare? = null,
    val views: List<SharedView> = emptyList(),
    val view: SharedView? = null,
    val problem: ShareProblem? = null,
    val loading: Boolean = true,
)

/**
 * The guest's look at one share, built from the owner's screens: fresh info first (views and expiry may have
 * changed), then each area the first time it opens. Nothing is kept beyond this ViewModel.
 */
@HiltViewModel
public class ShareViewModel @Inject constructor(
    private val repository: ShareRepository,
    private val content: SharedContent,
    private val saved: SavedStateHandle,
) : ViewModel() {
    public val id: String = saved.toRoute<ShareTarget.View>().id

    // The open area survives the process as the owner's tab does; info() confirms it is still shared.
    private val _state = MutableStateFlow(
        ShareUiState(share = repository.shares.value.firstOrNull { it.id == id }, view = saved.get<SharedView>(VIEW_KEY)),
    )
    public val state: StateFlow<ShareUiState> = _state.asStateFlow()

    // Each area reports for itself: a late refusal of one must not hide the area opened since.
    private fun context(view: SharedView) = AreaContext(
        viewModelScope,
        content,
        id,
        PagerEvents(whole = { p -> _state.update { it.copy(problem = p) } }, hidden = { hide(view) }),
        saved,
    )
    internal val gallery = GuestGallery(context(SharedView.SETS))
    internal val parts = GuestParts(context(SharedView.PARTS))
    internal val minifigs = GuestMinifigs(context(SharedView.MINIFIGS))
    internal val wanted = GuestWanted(context(SharedView.WANTED))
    internal val finances = GuestFinances(context(SharedView.FINANCES))

    private val areas: Map<SharedView, GuestArea> = mapOf(
        SharedView.SETS to gallery,
        SharedView.PARTS to parts,
        SharedView.MINIFIGS to minifigs,
        SharedView.WANTED to wanted,
        SharedView.FINANCES to finances,
    )

    init {
        open()
    }

    /** Info first; then the area that was open, or the first one shared. */
    public fun open() {
        viewModelScope.launch {
            _state.update { it.copy(loading = true, problem = null) }
            when (val r = repository.info(id)) {
                is ShareResult.Ok -> {
                    val views = ORDER.filter { it in r.value.views }
                    _state.update {
                        it.copy(
                            share = r.value,
                            views = views,
                            view = it.view?.takeIf { v -> v in views } ?: views.firstOrNull(),
                            loading = false
                        )
                    }
                    _state.value.view?.let { areas.getValue(it).start() }
                }
                else -> _state.update { it.copy(problem = r.problem() ?: ShareProblem.Other(""), loading = false) }
            }
        }
    }

    public fun select(view: SharedView) {
        if (view !in _state.value.views) return
        _state.update { it.copy(view = view) }
        saved[VIEW_KEY] = view
        areas.getValue(view).start()
    }

    /** Pulled down in an area: that area anew, and the info, whose expiry may have moved. */
    public fun refresh(view: SharedView) {
        viewModelScope.launch {
            when (val r = repository.info(id)) {
                is ShareResult.Ok -> _state.update { it.copy(share = r.value) }
                else -> r.problem()?.let { p -> if (p !is ShareProblem.Offline) _state.update { it.copy(problem = p) } }
            }
        }
        areas.getValue(view).refresh()
    }

    /** The owner took [gone] back: it leaves the bar; was it open, the first one left opens. */
    private fun hide(gone: SharedView) {
        val views = _state.value.views - gone
        val open = _state.value.view.takeIf { it != gone && it in views } ?: views.firstOrNull()
        _state.update { it.copy(views = views, view = open) }
        open?.let { areas.getValue(it).start() }
    }

    /** A detail's answers, kept while this share is open: the pane next to the list asks again after a rotation. */
    private val details = mutableMapOf<List<Any?>, Any>()

    public fun setDetail(setNumber: String): SetDetailLoads =
        details.getOrPut(listOf("set", setNumber)) { SetDetailLoads(viewModelScope, content, id, setNumber) } as SetDetailLoads

    public fun wantedDetail(setNumber: String): WantedLoads =
        details.getOrPut(listOf("wanted", setNumber)) { WantedLoads(viewModelScope, content, id, setNumber) } as WantedLoads

    /** A part ([colorId] set) or a minifigure ([colorId] null) from sets. */
    public fun component(number: String, colorId: Int?): ComponentLoads =
        details.getOrPut(listOf("component", number, colorId)) {
            ComponentLoads(viewModelScope, content, id, number, colorId)
        } as ComponentLoads

    /** Loads [view] for a detail opened from another area (finances), if the share shows it. */
    public fun prepare(view: SharedView) {
        if (view in _state.value.views) areas.getValue(view).start()
    }

    /** An image of the share's server, held in memory by the repository. */
    public suspend fun image(address: String): ByteArray? = content.image(id, address)
}

/** The saved-state key of the open area. */
private const val VIEW_KEY = "view"
