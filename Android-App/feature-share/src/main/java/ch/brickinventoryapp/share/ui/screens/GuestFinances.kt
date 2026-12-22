package ch.brickinventoryapp.share.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import ch.brickinventoryapp.model.domain.FiguresValuationView
import ch.brickinventoryapp.model.domain.FinanceOverviewView
import ch.brickinventoryapp.model.domain.ItemKind
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.PartsValuationView
import ch.brickinventoryapp.model.domain.ValuationView
import ch.brickinventoryapp.share.ui.viewmodel.DEFAULT_PERIOD
import ch.brickinventoryapp.share.ui.viewmodel.Loaded
import ch.brickinventoryapp.ui.components.LoadCircle
import ch.brickinventoryapp.ui.components.PartialLoadFailed
import ch.brickinventoryapp.ui.components.PrivacyShield
import ch.brickinventoryapp.ui.components.largeFont
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.ui.util.fmtMoneyOrDash
import ch.brickinventoryapp.uiinventory.finances.FinanceColumns
import ch.brickinventoryapp.uiinventory.finances.FinanceDetails
import ch.brickinventoryapp.uiinventory.finances.FinanceHero
import ch.brickinventoryapp.uiinventory.finances.PortfolioChart
import ch.brickinventoryapp.uiinventory.finances.chartTexts
import ch.brickinventoryapp.uiinventory.finances.financeCategoryFilter
import ch.brickinventoryapp.uiinventory.finances.financeFigRows
import ch.brickinventoryapp.uiinventory.finances.financeGrandTotal
import ch.brickinventoryapp.uiinventory.finances.financePartRows
import ch.brickinventoryapp.uiinventory.finances.financeSetRows
import ch.brickinventoryapp.uiinventory.finances.fmtDateTime
import ch.brickinventoryapp.uiinventory.finances.rememberNumbersLocale
import java.util.Locale

/** The finances' state for a guest: the period's overview and the valued rows of the three kinds. */
public data class GuestFinancesState(
    val period: String = DEFAULT_PERIOD,
    val categories: Set<String> = emptySet(),
    val overview: Loaded<FinanceOverviewView> = Loaded(),
    val sets: Loaded<ValuationView> = Loaded(),
    val parts: Loaded<PartsValuationView> = Loaded(),
    val figs: Loaded<FiguresValuationView> = Loaded(),
) {
    public fun shows(category: String): Boolean = categories.isEmpty() || category in categories
}

/** Where a tap on a valued row leads: a set, a part or a minifigure. */
public class GuestFinanceRows(
    public val openSet: (String) -> Unit,
    public val openPart: (partNumber: String, colorId: Int) -> Unit,
    public val openFig: (figNumber: String) -> Unit,
)

/** What the guest's finances can do: change the period, narrow the rows, open a row's detail. */
public class GuestFinancesActions(
    public val period: (String) -> Unit,
    public val toggle: (String) -> Unit,
    public val all: () -> Unit,
    public val refresh: () -> Unit,
    public val rows: GuestFinanceRows,
)

/**
 * The owner's finances page, read-only: market value and profit, the value curve with its period buttons, the
 * folded details, the category chips and the valued sets, parts and minifigures with their sum. What only the
 * purchase prices make is null where the share hides them, and the owner's cards then show a dash.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
public fun GuestFinances(
    state: GuestFinancesState,
    env: GuestEnv,
    actions: GuestFinancesActions,
    listState: LazyListState = rememberLazyListState(),
) {
    // The owner's values on the guest's device: no screenshot or recording, as in the owner's own app.
    PrivacyShield()
    val sets = state.sets.value
    val failure = state.sets.failure
    if (sets == null) {
        if (failure != null) AreaFailure(failure, actions.refresh) else LoadCircle()
        return
    }
    val currency = state.overview.value?.currency ?: sets.currency
    val fmtValue: (Money?) -> String = { fmtMoneyOrDash(it, currency) }
    val locale = rememberNumbersLocale()
    val loading = state.sets.loading || state.overview.loading
    PullToRefreshBox(isRefreshing = loading, onRefresh = actions.refresh, modifier = Modifier.testTag("guest-finances")) {
        BoxWithConstraints(Modifier.fillMaxSize()) {
            val edge = PaddingValues(horizontal = Spacing.large, vertical = Spacing.medium)
            FinanceColumns(
                maxWidth.value,
                listState,
                edge,
                Arrangement.spacedBy(10.dp),
                overview = { overviewItems(state, actions, locale, fmtValue) },
            ) {
                financeCategoryFilter(active = state.categories, toggleOn = actions.toggle, onAll = actions.all)
                financeSetRows(sets, state.shows("sets"), env.serverUrl, env.imageLoader, fmtValue, actions.rows.openSet)
                val manual = { kind: ItemKind, number: String, color: Int, _: String? ->
                    if (kind == ItemKind.FIG) actions.rows.openFig(number) else actions.rows.openPart(number, color)
                }
                financePartRows(state.parts.value, state.shows("parts"), env.serverUrl, env.imageLoader, fmtValue, manual)
                financeFigRows(state.figs.value, state.shows("figs"), env.serverUrl, env.imageLoader, fmtValue, manual)
                state.overview.value?.let { financeGrandTotal(it, fmtValue) }
            }
        }
    }
}

/** The owner's order: hero, curve with the period buttons, folded details; a failed part is said beside them. */
private fun LazyListScope.overviewItems(
    state: GuestFinancesState,
    actions: GuestFinancesActions,
    locale: Locale,
    fmtValue: (Money?) -> String,
) {
    for (failed in listOf(state.overview, state.parts, state.figs).mapNotNull { it.failure }.distinct()) {
        item { PartialLoadFailed(failed.asLoad(), actions.refresh) }
    }
    val overview = state.overview.value
    if (overview != null) item { FinanceHero(overview, fmtValue) }
    item {
        PortfolioChart(
            chart = overview?.chart,
            texts = overview?.let { chartTexts(it, locale, largeFont(), fmtValue) },
            isLoading = state.overview.loading,
            selectedPeriod = state.period,
            onPeriodChange = actions.period,
        )
    }
    if (overview != null) item { FinanceDetails(overview, fmtValue) { fmtDateTime(it, locale) } }
}
