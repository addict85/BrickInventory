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
import ch.brickinventoryapp.finances.ui.viewmodel.FinanceActions
import ch.brickinventoryapp.finances.ui.viewmodel.FinanceViewModel
import ch.brickinventoryapp.model.data.ScopeFilter
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.FinanceOverviewView
import ch.brickinventoryapp.model.domain.ItemKind
import ch.brickinventoryapp.model.domain.MemberView
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.util.fmtDatum
import ch.brickinventoryapp.model.util.numbersLocale
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.session.AppUiState
import ch.brickinventoryapp.shared.ui.ScopeFilterChip
import ch.brickinventoryapp.shared.ui.axisAmount
import ch.brickinventoryapp.shared.ui.chartSummary
import ch.brickinventoryapp.shared.ui.tickDate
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
import ch.brickinventoryapp.ui.util.fmtPercent
import ch.brickinventoryapp.uistate.Load
import ch.brickinventoryapp.uistate.loading
import coil3.ImageLoader
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Locale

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
    val financeState = condition.financeState

    val valuation = financeState.valuation
    val isLoading = financeState.valuationLoad.loading
    val valuationError = financeState.valuationLoad as? Load.Failure
    val serverUrl = state.serverUrl
    val partsValuation = financeState.partsValuation
    val figsValuation = financeState.figsValuation
    val overview = financeState.overview
    val onRefresh: () -> Unit = { refresh(actions, financeState) }

    val currencyCode = overview?.currency ?: valuation?.currency ?: CurrencyCode.EUR
    // Shared version (util/NumberFormatUtils.kt): the position of symbol and
    // amount is decided by the language, as in the web app.
    fun fmtPrice(v: String?): String = fmtMoneyOrDash(v, currencyCode)
    fun fmtValue(v: Money?): String = fmtMoneyOrDash(v, currencyCode)

    // Without a valuation: loading, failed or genuinely no prices (FinanceWithoutValuation).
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
    val locale = rememberNumbersLocale()

    PullToRefreshBox(isRefreshing = isLoading, onRefresh = onRefresh) {
      BoxWithConstraints(Modifier.fillMaxSize()) {
        val edge = PaddingValues(horizontal = Spacing.large, vertical = Spacing.medium)
        val spacing = Arrangement.spacedBy(10.dp)
        val overviewItems: LazyListScope.() -> Unit = {
            financeOverviewItems(condition, actions, locale, ::fmtValue, onOpenVouchers)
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
        FinanceColumns(maxWidth.value, listState, edge, spacing, overviewItems) {
            rows()
            if (overview != null) financeGrandTotal(overview, ::fmtValue)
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

private fun refresh(actions: FinanceActions, financeState: FinanceUiState) {
    actions.loadValuation()
    actions.loadOverview(financeState.period)
}

/**
 * In the web page's order: the chart, the four cards, the note, the price range. Every number
 * from the server's overview; the rows below come from the valuations.
 */
private fun LazyListScope.financeOverviewItems(
    condition: FinanceState,
    actions: FinanceActions,
    locale: Locale,
    fmtValue: (Money?) -> String,
    onOpenVouchers: (() -> Unit)?,
) {
    val financeState = condition.financeState
    val overview = financeState.overview
    val members = condition.glance.householdMembers
    val onRefresh = { refresh(actions, financeState) }
    // Account filter — appears only for a main account with sub-accounts. It applies to
    // ALL numbers of this tab: curve, cards, sets, parts and minifigures.
    if (members.size > 1) item {
        FinanceScopeRow(members, condition.glance.scopeModes[ScopeFilter.View.FINANCE] ?: ScopeFilter.ALL) {
            actions.setScope(ScopeFilter.View.FINANCE, it)
        }
    }
    // A refresh that failed is said, next to whatever is still shown.
    for (load in listOf(financeState.valuationLoad, financeState.extrasLoad, financeState.overviewLoad).distinct())
        if (load is Load.Failure) item { PartialLoadFailed(load, onRefresh) }
    val asOf = overview?.asOf
    if (financeState.overviewStored && asOf != null) item { StoredOverviewNote(fmtDateTime(asOf, locale)) }
    if (overview != null) item { FinanceHero(overview, fmtValue) }
    item {
        PortfolioChart(
            chart = overview?.chart,
            texts = overview?.let { chartTexts(it, locale, largeFont(), fmtValue) },
            isLoading = financeState.overviewLoad.loading,
            selectedPeriod = financeState.period,
            onPeriodChange = { actions.loadOverview(it) },
        )
    }
    if (overview != null) item { FinanceDetails(overview, fmtValue) { fmtDateTime(it, locale) } }
    if (onOpenVouchers != null) item { CrossLink(stringResource(R.string.vouchers_title), onOpenVouchers) }
}

/** The locale of numbers and dates; the configuration is the key, so a language change reformats. */
@Composable
private fun rememberNumbersLocale(): Locale {
    val config = LocalConfiguration.current
    return remember(config) { numbersLocale(config.locales[0], Locale.getDefault()) }
}

/** The chart's labels in the display language: amounts short at large font („1.7k“). */
@Composable
private fun chartTexts(o: FinanceOverviewView, locale: Locale, compact: Boolean, fmtValue: (Money?) -> String): ChartTexts {
    val c = o.chart
    val day = { at: Instant -> fmtDatum(at, locale).orEmpty() }
    val amount = { v: Double -> fmtValue(Money.from(v)) }
    val summary = chartSummary(c)?.let { z ->
        val percent = z.changePercent
        if (percent == null) stringResource(R.string.chart_summary_no_change, day(z.of), day(z.until), amount(z.begin), amount(z.end))
        else stringResource(R.string.chart_summary, day(z.of), day(z.until), amount(z.begin), amount(z.end), fmtPercent(percent))
    }
    return ChartTexts(
        marketValue = fmtValue(o.cards.marketValue),
        xTicks = c.xTicks.map { tickDate(it.date, it.monthly, locale) },
        yTicks = c.yTicks.map { axisAmount(it.value, o.currency, locale, compact) },
        reference = c.referenceLine?.let { stringResource(R.string.chart_reference, fmtValue(it.value)) },
        since = c.change?.let { stringResource(R.string.chart_change_since, day(it.since)) },
        summary = summary.orEmpty(),
    )
}

/** A moment as date and time of day, as the „Stand von“ line and the price age say it. */
private fun fmtDateTime(at: Instant, locale: Locale): String =
    DateTimeFormatter.ofLocalizedDateTime(FormatStyle.SHORT).withLocale(locale).withZone(ZoneId.systemDefault()).format(at)

/**
 * Without a valuation: loading, failed (with a reason and a retry) or
 * genuinely no prices; an error must not look like „keine Preisdaten“.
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
