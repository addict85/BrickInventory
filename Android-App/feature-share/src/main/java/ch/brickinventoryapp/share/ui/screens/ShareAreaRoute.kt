package ch.brickinventoryapp.share.ui.screens

import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.grid.LazyGridState
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ViewInAr
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import ch.brickinventoryapp.dataapi.share.SharedPdf
import ch.brickinventoryapp.dataapi.share.SharedView
import ch.brickinventoryapp.model.address.AddressRules
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.share.ui.GuestOpen
import ch.brickinventoryapp.share.ui.viewmodel.ShareViewModel
import ch.brickinventoryapp.ui.components.HintText
import ch.brickinventoryapp.ui.components.ListAndDetail
import ch.brickinventoryapp.ui.components.LocalOpenDetail
import ch.brickinventoryapp.ui.components.StateHint
import ch.brickinventoryapp.ui.components.detailKey
import ch.brickinventoryapp.ui.listAndDetail

/** What the open area's details need beyond the share: where its pages lead, links and the PDF viewer. */
public class GuestDetailsEnv(
    public val pages: GuestOpen,
    public val addresses: AddressRules,
    public val onOpenPdf: (SharedPdf, title: String) -> Unit,
)

/**
 * The open area of a share: its state from the ViewModel, its taps as in the owner's app. On a wide window the
 * detail sits next to the list (the gallery keeps its place for it even before a tap); on the phone a set and a
 * wishlist entry open their page, a part or figure from sets its sheet. The scroll states live here, above the
 * area, so a trip to a detail and back finds the list where it was.
 */
@Composable
public fun ShareAreaRoute(vm: ShareViewModel, view: SharedView, env: GuestEnv, details: GuestDetailsEnv) {
    // Kind and keys of the open detail; a list so that it survives a rotation.
    var open by rememberSaveable(view) { mutableStateOf<List<String>?>(null) }
    // Here, above the panes: the list keeps its place when a detail opens beside it.
    val scrolls = AreaScrolls(rememberLazyGridState(), rememberLazyGridState(), rememberLazyGridState(), rememberLazyListState())
    BoxWithConstraints {
        val sideBySide = listAndDetail(maxWidth.value)
        val area = AreaTaps(vm, sideBySide, details.pages) { open = it }
        val list: @Composable () -> Unit = {
            CompositionLocalProvider(LocalOpenDetail provides open?.let { openKey(it) }) { AreaListRoute(vm, view, env, area, scrolls) }
        }
        val pane = open
        when {
            sideBySide && pane != null -> ListAndDetail(onCloseDetail = { open = null }, list = list) {
                key(pane) { PaneRoute(vm, pane, env, details, asDialog = false, onClose = { open = null }) { area.set(it) } }
            }
            // The owner's gallery keeps the detail's place on a wide window, before the first tap too.
            sideBySide && view == SharedView.SETS -> ListAndDetail(list = list) {
                StateHint { HintText(Icons.Default.ViewInAr, stringResource(R.string.gallery_detail_empty)) }
            }
            else -> {
                list()
                // A part or figure from sets as the owner's sheet over the list.
                if (pane != null) PaneRoute(vm, pane, env, details, asDialog = true, onClose = { open = null }) { area.set(it) }
            }
        }
    }
}

/** Where a tap in a list leads: the pane on a wide window, else the owner's page or sheet. */
private class AreaTaps(
    private val vm: ShareViewModel,
    private val sideBySide: Boolean,
    private val pages: GuestOpen,
    private val show: (List<String>?) -> Unit,
) {
    fun set(setNumber: String) = if (sideBySide) show(listOf(SET, setNumber)) else pages.set(setNumber)

    fun wanted(setNumber: String, condition: Condition) =
        if (sideBySide) show(listOf(WANTED, setNumber, condition.identifier)) else pages.wanted(setNumber, condition.identifier)

    fun part(partNumber: String, colorId: Int) = show(listOf(PART, partNumber, colorId.toString()))

    fun minifig(figNumber: String) = show(listOf(FIG, figNumber))

    fun manualPart(partNumber: String, colorId: Int) =
        if (sideBySide) show(listOf(MANUAL_PART, partNumber, colorId.toString())) else pages.manual(partNumber, colorId)

    fun manualFig(figNumber: String) = if (sideBySide) show(listOf(MANUAL_FIG, figNumber)) else pages.manual(figNumber, null)

    fun refresh(view: SharedView) = vm.refresh(view)
}

/** The tile the owner's lists mark while its detail is open next to them. */
private fun openKey(open: List<String>): String = when (open[0]) {
    PART, MANUAL_PART -> detailKey("part", open[1], open[2].toInt())
    FIG, MANUAL_FIG -> detailKey("fig", open[1])
    WANTED -> "${open[1]}|${open[2]}"
    else -> open[1]
}

/** The detail of [open] as the owner shows it next to the list ([asDialog] false) or, for a part, as a sheet. */
@Composable
private fun PaneRoute(
    vm: ShareViewModel,
    open: List<String>,
    env: GuestEnv,
    details: GuestDetailsEnv,
    asDialog: Boolean,
    onClose: () -> Unit,
    onOpenSet: (String) -> Unit,
) {
    when (open[0]) {
        SET -> SharedSetRoute(vm.setDetail(open[1]), env, details.addresses, details.onOpenPdf, onClose)
        WANTED -> GuestWantedRoute(vm.wantedDetail(open[1]), Condition.from(open[2]) ?: Condition.NEW, env, details.addresses, onClose)
        PART -> GuestSetItem(vm.component(open[1], open[2].toInt()), env, asDialog, onClose, onOpenSet)
        FIG -> GuestSetItem(vm.component(open[1], null), env, asDialog, onClose, onOpenSet)
        MANUAL_PART -> {
            // From the finances the parts area may not have loaded yet: the entry comes from its single parts.
            LaunchedEffect(Unit) { vm.prepare(SharedView.PARTS) }
            val manual by vm.parts.manual.state.collectAsStateWithLifecycle()
            val part = manual.value?.rows?.firstOrNull { it.partNumber == open[1] && it.colorId == open[2].toInt() }
            GuestManualScreen(part, null, open[1], env, onClose)
        }
        MANUAL_FIG -> {
            LaunchedEffect(Unit) { vm.prepare(SharedView.MINIFIGS) }
            val manual by vm.minifigs.manual.state.collectAsStateWithLifecycle()
            GuestManualScreen(null, manual.value?.rows?.firstOrNull { it.figNumber == open[1] }, open[1], env, onClose)
        }
    }
}

private const val SET = "set"
private const val WANTED = "wanted"
private const val PART = "part"
private const val FIG = "fig"
private const val MANUAL_PART = "manual-part"
private const val MANUAL_FIG = "manual-fig"

/** The scroll states of the areas' lists. */
private class AreaScrolls(val sets: LazyGridState, val parts: LazyGridState, val figs: LazyGridState, val finances: LazyListState)

/** The list of [view] with the owner's composables; its taps go to [taps]. */
@Composable
private fun AreaListRoute(vm: ShareViewModel, view: SharedView, env: GuestEnv, taps: AreaTaps, scrolls: AreaScrolls) {
    val refresh = { taps.refresh(view) }
    when (view) {
        SharedView.SETS -> {
            val g = vm.gallery
            val query by g.query.collectAsStateWithLifecycle()
            val sets by g.sets.state.collectAsStateWithLifecycle()
            val stats by g.stats.state.collectAsStateWithLifecycle()
            val actions = remember(g, taps) { GuestGalleryActions(g::search, g::theme, g::sort, g.sets::more, refresh, taps::set) }
            GuestGallery(GuestGalleryState(query, sets, stats), env, actions, scrolls.sets)
        }
        SharedView.PARTS -> {
            val p = vm.parts
            val query by p.query.collectAsStateWithLifecycle()
            val parts by p.parts.state.collectAsStateWithLifecycle()
            val manual by p.manual.state.collectAsStateWithLifecycle()
            val facts by p.facts.state.collectAsStateWithLifecycle()
            val actions = remember(p, taps) {
                val list = GuestListControls(p::search, p::order, p::view, p.parts::more, refresh)
                GuestPartsActions(list, p::color, p::category, p::spare, taps::part, taps::manualPart)
            }
            GuestParts(GuestPartsState(query, parts, manual, facts), env, actions, scrolls.parts)
        }
        SharedView.MINIFIGS -> {
            val m = vm.minifigs
            val search by m.search.collectAsStateWithLifecycle()
            val order by m.order.collectAsStateWithLifecycle()
            val listView by m.view.collectAsStateWithLifecycle()
            val figs by m.figs.state.collectAsStateWithLifecycle()
            val manual by m.manual.state.collectAsStateWithLifecycle()
            val stats by m.stats.state.collectAsStateWithLifecycle()
            val actions = remember(m, taps) {
                GuestMinifigsActions(GuestListControls(m::search, m::order, m::view, m.figs::more, refresh), taps::minifig, taps::manualFig)
            }
            GuestMinifigs(GuestMinifigsState(search, order, listView, figs, manual, stats), env, actions, scrolls.figs)
        }
        SharedView.WANTED -> {
            val w = vm.wanted
            val query by w.query.collectAsStateWithLifecycle()
            val items by w.items.state.collectAsStateWithLifecycle()
            val actions = remember(w, taps) { GuestWantedActions(w::search, w::condition, w::sort, w.items::more, refresh, taps::wanted) }
            GuestWanted(GuestWantedState(query, items), env, actions)
        }
        SharedView.FINANCES -> {
            val f = vm.finances
            val period by f.period.collectAsStateWithLifecycle()
            val categories by f.categories.collectAsStateWithLifecycle()
            val overview by f.overview.state.collectAsStateWithLifecycle()
            val sets by f.sets.state.collectAsStateWithLifecycle()
            val parts by f.parts.state.collectAsStateWithLifecycle()
            val figs by f.figs.state.collectAsStateWithLifecycle()
            val actions = remember(f, taps) {
                GuestFinancesActions(f::period, f::toggle, f::all, refresh, GuestFinanceRows(taps::set, taps::manualPart, taps::manualFig))
            }
            GuestFinances(GuestFinancesState(period, categories, overview, sets, parts, figs), env, actions, scrolls.finances)
        }
    }
}
