package ch.brickinventoryapp.share.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.BookmarkBorder
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import ch.brickinventoryapp.dataapi.share.SharePage
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.WantedItemView
import ch.brickinventoryapp.model.domain.WantedSort
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.share.ui.viewmodel.Paged
import ch.brickinventoryapp.share.ui.viewmodel.WantedQuery
import ch.brickinventoryapp.ui.components.HintText
import ch.brickinventoryapp.ui.components.LoadCircle
import ch.brickinventoryapp.ui.components.LocalOpenDetail
import ch.brickinventoryapp.ui.components.Moved
import ch.brickinventoryapp.ui.components.SearchField
import ch.brickinventoryapp.ui.components.SelectionChip
import ch.brickinventoryapp.ui.components.SortMenu
import ch.brickinventoryapp.ui.components.StateHint
import ch.brickinventoryapp.ui.components.searchFieldWidth
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.uiinventory.gallery.label
import ch.brickinventoryapp.uiinventory.wanted.WANTED_COLUMN
import ch.brickinventoryapp.uiinventory.wanted.WantedItemRow

/** The wishlist's state for a guest. */
public data class GuestWantedState(val query: WantedQuery = WantedQuery(), val items: Paged<SharePage<WantedItemView>> = Paged())

/** What the guest's wishlist can do. */
public class GuestWantedActions(
    public val search: (String) -> Unit,
    public val condition: (Condition?) -> Unit,
    public val sort: (WantedSort) -> Unit,
    public val more: () -> Unit,
    public val refresh: () -> Unit,
    public val open: (setNumber: String, condition: Condition) -> Unit,
)

/**
 * The owner's wishlist, read-only: search and sort, the condition chips and the owner's rows, loading further at
 * the end. No add button and no scanner.
 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
public fun GuestWanted(state: GuestWantedState, env: GuestEnv, actions: GuestWantedActions) {
    var searchInput by remember(state.query.search) { mutableStateOf(state.query.search) }
    Column(Modifier.fillMaxSize()) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
            SearchField(
                value = searchInput,
                onValue = {
                    searchInput = it
                    actions.search(it)
                },
                placeholder = stringResource(R.string.wanted_search),
                modifier = Modifier.searchFieldWidth(this),
            )
            SortMenu(
                // A wishlist price is a market price: every sort stays, also without purchase prices.
                options = WantedSort.entries.map { it to it.label() },
                chosen = state.query.sort,
                onChoice = actions.sort,
                modifier = Modifier.padding(end = Spacing.tiny),
                default = WantedSort.DEFAULT,
            )
        }
        FlowRow(
            Modifier.padding(horizontal = Spacing.edge).padding(bottom = Spacing.small),
            horizontalArrangement = Arrangement.spacedBy(Spacing.small),
        ) {
            listOf(
                null to R.string.filter_condition_all,
                Condition.NEW to R.string.condition_new,
                Condition.USED to R.string.condition_used
            )
                .forEach { (value, text) ->
                    SelectionChip(
                        selected = value == state.query.condition,
                        onClick = { actions.condition(value) },
                        label = { Text(stringResource(text)) },
                    )
                }
        }
        val page = state.items.value
        val failure = state.items.failure
        val filtered = searchInput.isNotBlank() || state.query.condition != null
        when {
            page == null && failure != null -> AreaFailure(failure, actions.refresh)
            page == null -> LoadCircle()
            page.rows.isEmpty() -> StateHint {
                HintText(Icons.Default.BookmarkBorder, stringResource(if (filtered) R.string.wanted_no_results else R.string.wanted_empty))
            }
            else -> PullToRefreshBox(
                isRefreshing = state.items.loading,
                onRefresh = actions.refresh,
                modifier = Modifier.fillMaxSize().padding(horizontal = Spacing.edge),
            ) {
                WantedGrid(state, page, env, actions)
            }
        }
    }
}

@Composable
private fun WantedGrid(state: GuestWantedState, page: SharePage<WantedItemView>, env: GuestEnv, actions: GuestWantedActions) {
    // The entry whose detail is open next to the list (wide window) is marked, as the owner's.
    val chosen = LocalOpenDetail.current
    BoxWithConstraints {
        val multiColumn = maxWidth >= WANTED_COLUMN * 2
        LazyVerticalGrid(
            columns = GridCells.Adaptive(WANTED_COLUMN),
            modifier = Modifier.fillMaxSize().testTag("guest-wanted"),
            verticalArrangement = Arrangement.spacedBy(Spacing.small),
            horizontalArrangement = Arrangement.spacedBy(Spacing.small),
            contentPadding = PaddingValues(bottom = Spacing.large),
        ) {
            // No keys from the rows alone: one set can stand twice, new and used.
            items(page.rows, key = { "${it.setNumber}|${it.condition.identifier}" }) { w ->
                Moved {
                    WantedItemRow(
                        w,
                        env.serverUrl,
                        env.imageLoader,
                        chosen = chosen == "${w.setNumber}|${w.condition.identifier}",
                        onOpen = { actions.open(w.setNumber, w.condition) },
                        multiColumn = multiColumn,
                    )
                }
            }
            loadMore(state.items.more, state.items.loadingMore, page.rows.size, actions.more)
        }
    }
}
