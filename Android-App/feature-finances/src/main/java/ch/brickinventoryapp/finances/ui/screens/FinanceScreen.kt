package ch.brickinventoryapp.finances.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import ch.brickinventoryapp.finances.ui.FinanceUiState
import ch.brickinventoryapp.finances.ui.financeHeader
import ch.brickinventoryapp.finances.ui.viewmodel.FinanceActions
import ch.brickinventoryapp.finances.ui.viewmodel.FinanceViewModel
import ch.brickinventoryapp.model.data.ScopeFilter
import ch.brickinventoryapp.model.domain.ChartAxis
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.ItemKind
import ch.brickinventoryapp.model.domain.MemberView
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.PricePoint
import ch.brickinventoryapp.model.util.numbersLocale
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.session.AppUiState
import ch.brickinventoryapp.shared.ui.ScopeFilterChip
import ch.brickinventoryapp.shared.ui.localAxis
import ch.brickinventoryapp.shared.ui.localValues
import ch.brickinventoryapp.state.ui.ScopeUiState
import ch.brickinventoryapp.ui.components.CrossLink
import ch.brickinventoryapp.ui.components.EmptySymbol
import ch.brickinventoryapp.ui.components.LoadState
import ch.brickinventoryapp.ui.components.PartialLoadFailed
import ch.brickinventoryapp.ui.components.largeFont
import ch.brickinventoryapp.ui.components.withFont
import ch.brickinventoryapp.ui.loadingIndicator
import ch.brickinventoryapp.ui.sentence
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.ui.twoColumn
import ch.brickinventoryapp.ui.util.fmtMoneyOrDash
import ch.brickinventoryapp.uistate.Load
import ch.brickinventoryapp.uistate.loading
import coil3.ImageLoader

/** What the finances tab shows; the route collects it from the flows. */
internal data class FinanceState(
    val state: AppUiState,
    val glance: ScopeUiState,
    val financeState: FinanceUiState,
)

/** The finances tab at the navigation destination: passes state and actions to [FinanceScreen]. */
@Composable
fun FinanceRoute(
    vm: FinanceViewModel,
    imageLoader: ImageLoader,
    onSetClick: (String) -> Unit = {},
    onManualClick: (type: ItemKind, id: String, colorId: Int, name: String?) -> Unit = { _, _, _, _ -> },
    listState: LazyListState = rememberLazyListState(),
    onOpenVouchers: (() -> Unit)? = null,
) {
    val state by vm.state.collectAsStateWithLifecycle()
    val glance by vm.viewport.collectAsStateWithLifecycle()
    val financeState by vm.financeState.collectAsStateWithLifecycle()
    FinanceScreen(FinanceState(state, glance, financeState), vm, imageLoader, onSetClick, onManualClick, listState, onOpenVouchers)
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun FinanceScreen(
    condition: FinanceState,
    actions: FinanceActions,
    imageLoader: ImageLoader,
    /** Click on a set — only the graph knows the NavController. */
    onSetClick: (String) -> Unit = {},
    /** Click on a manually entered item, likewise. */
    onManualClick: (type: ItemKind, id: String, colorId: Int, name: String?) -> Unit = { _, _, _, _ -> },
    /** Scroll state from outside: the target is discarded when a detail is opened. */
    listState: LazyListState = rememberLazyListState(),
    /** Vouchers are money too, but live under „Mehr“: the overview points there. */
    onOpenVouchers: (() -> Unit)? = null,
) {
    val state = condition.state
    val glance = condition.glance
    val financeState = condition.financeState

    val valuation = financeState.valuation
    val isLoading = financeState.valuationLoad.loading
    val valuationError = financeState.valuationLoad as? Load.Failure
    val serverUrl = state.serverUrl
    val partsValuation = financeState.partsValuation
    val figsValuation = financeState.figsValuation
    val pnl = financeState.pnl
    val householdMembers = glance.householdMembers
    val scopeMode = glance.scopeModes[ScopeFilter.View.FINANCE]
        ?: ScopeFilter.ALL

    val onScopeChange: (String) -> Unit = { actions.setScope(ScopeFilter.View.FINANCE, it) }
    val onPeriodChange: (String) -> Unit = { actions.loadPortfolioHistory(it) }
    val onRefresh: () -> Unit = { actions.loadValuation(); actions.loadPortfolioHistory(financeState.historyPeriod) }

    val currencyCode = valuation?.currency ?: CurrencyCode.EUR
    // Shared version (util/NumberFormatUtils.kt): the position of symbol and
    // amount is decided by the language, as in the web app.
    fun fmtPrice(v: String?): String = fmtMoneyOrDash(v, currencyCode)
    fun fmtValue(v: Money?): String = fmtMoneyOrDash(v, currencyCode)

    // Without a valuation: loading, failed (with a reason and a retry) or
    // genuinely no prices — before, an error looked like „keine Preisdaten“.
    if (valuation == null) {
        FinanceWithoutValuation(isLoading, valuationError, onRefresh)
        return
    }

    // The category filter comes from the tab's state, not from a
    // `remember` — otherwise it would reset to „alle“ after every excursion into a detail
    // (see FinanceUiState.categories). An empty set means: no restriction.
    val categories = financeState.categories
    val showSets  = financeState.shows("sets")
    val showParts = financeState.shows("parts")
    val showFigs  = financeState.shows("figs")

    PullToRefreshBox(isRefreshing = isLoading, onRefresh = onRefresh) {
      BoxWithConstraints(Modifier.fillMaxSize()) {
        val edge = PaddingValues(horizontal = Spacing.large, vertical = Spacing.medium)
        val spacing = Arrangement.spacedBy(10.dp)
        // Overview: account filter, header tile, then the history — the market value is the first
        // question, the curve explains it. The sum stands after the rows.
        val overview: LazyListScope.() -> Unit = {
            // Account filter — appears only for a main account with sub-accounts. It applies to
            // ALL numbers of this tab: curve, tiles, sets, parts and minifigures.
            if (householdMembers.size > 1) item { FinanceScopeRow(householdMembers, scopeMode, onScopeChange) }
            financeSummaryCards(valuation, partsValuation, figsValuation, pnl, ::fmtPrice)
            if (financeState.extrasLoad is Load.Failure) item { PartialLoadFailed(financeState.extrasLoad, actions::loadValuation) }
            item {
                // Without a market value there is no trend, as on the web: the history would then carry only
                // purchase prices, and „+0.0 %“ next to „—“ would claim no movement.
                val withValue = financeHeader(valuation, partsValuation, figsValuation, pnl).value.signum() > 0
                FinanceHistory(financeState, currencyCode, withValue, onPeriodChange)
            }
            if (onOpenVouchers != null) item {
                CrossLink(stringResource(R.string.vouchers_title), onOpenVouchers)
            }
        }
        // The rows: filter, sets, parts, minifigures.
        val rows: LazyListScope.() -> Unit = {
            financeCategoryFilter(
                active = categories,
                toggleOn = { actions.toggleFinanceCategory(it) },
                onAll = { actions.resetFinanceCategories() },
            )
            financeSetRows(valuation, showSets, serverUrl, imageLoader, ::fmtValue, onSetClick)
            financePartRows(partsValuation, showParts, serverUrl, imageLoader, ::fmtPrice, ::fmtValue, onManualClick)
            financeFigRows(figsValuation, showFigs, serverUrl, imageLoader, ::fmtPrice, ::fmtValue, onManualClick)
        }
        FinanceColumns(maxWidth.value, listState, edge, spacing, overview) {
            rows()
            financeGrandTotal(valuation, partsValuation, figsValuation, pnl, ::fmtPrice)
        }
      }
    }
}

/**
 * Right-aligned, only in this tab: gallery, parts and minifigures stay
 * left-aligned, because a search field and a filter bar sit next to them there.
 */
@Composable
private fun FinanceScopeRow(members: List<MemberView>, scopeMode: String, onSelect: (String) -> Unit) {
    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
        ScopeFilterChip(members = members, current = scopeMode, onSelect = onSelect)
    }
}

/** The value history with its period choice. */
@Composable
private fun FinanceHistory(financeState: FinanceUiState, currencyCode: CurrencyCode, withValue: Boolean, onPeriodChange: (String) -> Unit) {
    val (historyPoints, historyYAxis) = rememberHistoryAxes(financeState, financeState.valuation?.currency)
    PortfolioChart(
        points = historyPoints, yAxis = historyYAxis,
        currency = currencyCode, isLoading = financeState.history.loading,
        selectedPeriod = financeState.historyPeriod,
        periodChangePct = financeState.historyPeriodChangePct.takeIf { withValue },
        onPeriodChange = onPeriodChange
    )
}

/**
 * The history's axes in the display's language: the configuration is the key, so that a
 * language change reformats without reloading. Short at large font („1.7k“): written out, the
 * axis took up a third of the width.
 */
@Composable
private fun rememberHistoryAxes(financeState: FinanceUiState, valuationCurrency: CurrencyCode?): Pair<List<PricePoint>, List<ChartAxis>> {
    val config = LocalConfiguration.current
    val numbers = remember(config) {
        numbersLocale(config.locales[0], java.util.Locale.getDefault())
    }
    val historyPoints = remember(financeState.historyPoints, financeState.historyDays, numbers) {
        localAxis(financeState.historyPoints, financeState.historyDays, numbers)
    }
    val compact = largeFont()
    val historyYAxis = remember(financeState.historyYAxis, financeState.historyCurrency, valuationCurrency, numbers, compact) {
        val w = financeState.historyCurrency ?: valuationCurrency
        if (w == null) financeState.historyYAxis else localValues(financeState.historyYAxis, w, numbers, compact)
    }
    return historyPoints to historyYAxis
}

/**
 * Without a valuation: loading, failed (with a reason and a retry) or
 * genuinely no prices — before, an error looked like „keine Preisdaten“.
 */
@Composable
private fun FinanceWithoutValuation(isLoading: Boolean, valuationError: Load.Failure?, onRefresh: () -> Unit) {
    val errorText = valuationError?.message?.sentence()
    LoadState(
        display = loadingIndicator(hasContent = false, loading = isLoading, error = errorText, filtered = false),
        error = errorText,
        onAgain = onRefresh,
        errorClass = valuationError?.kind,
        loading = {
            Box(Modifier.fillMaxSize(), Alignment.Center) {
                Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(Spacing.medium)) {
                    CircularProgressIndicator()
                    Text(stringResource(R.string.finance_loading), style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        },
        empty = {
            EmptySymbol(Icons.Default.Savings, 48.dp)
            Text(stringResource(R.string.finance_no_data), fontWeight = FontWeight.SemiBold)
            Button(onClick = onRefresh) {
                Icon(Icons.Default.Refresh, null, Modifier.size(withFont(16.dp)))
                Spacer(Modifier.width(6.dp))
                Text(stringResource(R.string.finance_load_prices))
            }
        },
    ) {}
}

/**
 * From tablet width on, two columns like the set detail page: the overview on the left, the
 * rows on the right. Single-column, the amount and label of a row sat an arm's length apart.
 * The sum closes off the rows on the right: on the left it stood next to a half-empty column.
 */
@Composable
private fun FinanceColumns(
    widthDp: Float,
    listState: LazyListState,
    edge: PaddingValues,
    spacing: Arrangement.Vertical,
    overview: LazyListScope.() -> Unit,
    rows: LazyListScope.() -> Unit,
) {
    if (twoColumn(widthDp)) {
        Row(Modifier.fillMaxSize()) {
            LazyColumn(Modifier.weight(1f).fillMaxHeight(), contentPadding = edge, verticalArrangement = spacing) {
                overview()
            }
            LazyColumn(Modifier.weight(1f).fillMaxHeight(), state = listState, contentPadding = edge,
                verticalArrangement = spacing) {
                rows()
            }
        }
    } else {
        LazyColumn(state = listState, contentPadding = edge, verticalArrangement = spacing) {
            overview()
            rows()
        }
    }
}
