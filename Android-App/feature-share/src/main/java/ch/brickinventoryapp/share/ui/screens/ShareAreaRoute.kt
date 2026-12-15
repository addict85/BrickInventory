package ch.brickinventoryapp.share.ui.screens

import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import ch.brickinventoryapp.dataapi.share.SharedView
import ch.brickinventoryapp.share.ui.GuestOpen
import ch.brickinventoryapp.share.ui.viewmodel.ShareViewModel

/**
 * The open area of a share: its state from the ViewModel, its taps to the share's detail pages. The scroll
 * states live here, above the area, so a trip to a detail and back finds the list where it was.
 */
@Composable
internal fun ShareAreaRoute(vm: ShareViewModel, view: SharedView, env: GuestEnv, open: GuestOpen) {
    val refresh = { vm.refresh(view) }
    when (view) {
        SharedView.SETS -> {
            val g = vm.gallery
            val query by g.query.collectAsStateWithLifecycle()
            val sets by g.sets.state.collectAsStateWithLifecycle()
            val stats by g.stats.state.collectAsStateWithLifecycle()
            val actions = remember(g) { GuestGalleryActions(g::search, g::theme, g::sort, g.sets::more, refresh, open::set) }
            GuestGallery(GuestGalleryState(query, sets, stats), env, actions, rememberLazyGridState())
        }
        SharedView.PARTS -> {
            val p = vm.parts
            val query by p.query.collectAsStateWithLifecycle()
            val parts by p.parts.state.collectAsStateWithLifecycle()
            val manual by p.manual.state.collectAsStateWithLifecycle()
            val facts by p.facts.state.collectAsStateWithLifecycle()
            val actions = remember(p) {
                GuestPartsActions(p::search, p::color, p::category, p::spare, p::order, p::view, p.parts::more, refresh, open::part)
            }
            GuestParts(GuestPartsState(query, parts, manual, facts), env, actions, rememberLazyGridState())
        }
        SharedView.MINIFIGS -> {
            val m = vm.minifigs
            val search by m.search.collectAsStateWithLifecycle()
            val order by m.order.collectAsStateWithLifecycle()
            val listView by m.view.collectAsStateWithLifecycle()
            val figs by m.figs.state.collectAsStateWithLifecycle()
            val manual by m.manual.state.collectAsStateWithLifecycle()
            val stats by m.stats.state.collectAsStateWithLifecycle()
            val actions = remember(m) { GuestMinifigsActions(m::search, m::order, m::view, m.figs::more, refresh, open::minifig) }
            GuestMinifigs(GuestMinifigsState(search, order, listView, figs, manual, stats), env, actions, rememberLazyGridState())
        }
        SharedView.WANTED -> {
            val w = vm.wanted
            val query by w.query.collectAsStateWithLifecycle()
            val items by w.items.state.collectAsStateWithLifecycle()
            val actions = remember(w) {
                GuestWantedActions(w::search, w::condition, w::sort, w.items::more, refresh) { n, c -> open.wanted(n, c.identifier) }
            }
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
            val actions = remember(f) { GuestFinancesActions(f::period, f::toggle, f::all, refresh, open::set, open::part, open::minifig) }
            GuestFinances(GuestFinancesState(period, categories, overview, sets, parts, figs), env, actions, rememberLazyListState())
        }
    }
}
