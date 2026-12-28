package ch.brickinventoryapp.finances.ui.screens

import androidx.compose.material3.SnackbarHostState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.tooling.preview.Preview
import ch.brickinventoryapp.finances.ui.FinanceUiState
import ch.brickinventoryapp.finances.ui.VoucherUiState
import ch.brickinventoryapp.finances.ui.viewmodel.FinanceActions
import ch.brickinventoryapp.model.domain.ChartChangeView
import ch.brickinventoryapp.model.domain.ChartPointView
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.FinanceOverviewView
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.OverviewCardsView
import ch.brickinventoryapp.model.domain.OverviewChartView
import ch.brickinventoryapp.model.domain.OverviewExcludedView
import ch.brickinventoryapp.model.domain.OverviewPositionsView
import ch.brickinventoryapp.model.domain.OverviewSectionsView
import ch.brickinventoryapp.model.domain.PriceRangeView
import ch.brickinventoryapp.model.domain.SectionSumView
import ch.brickinventoryapp.model.domain.TimeTickView
import ch.brickinventoryapp.model.domain.ValuationView
import ch.brickinventoryapp.model.domain.ValueTickView
import ch.brickinventoryapp.model.domain.VoucherView
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.session.AppUiState
import ch.brickinventoryapp.state.ui.ScopeUiState
import ch.brickinventoryapp.ui.preview.PreviewFrame
import ch.brickinventoryapp.ui.preview.previewActions
import ch.brickinventoryapp.ui.preview.previewImageLoader
import ch.brickinventoryapp.uistate.ErrorClass
import ch.brickinventoryapp.uistate.Load
import java.time.Instant

// Finances and vouchers in their main states; Roborazzi photographs every preview
// (build-logic, PreviewScreenshotConvention).

private val chf = CurrencyCode("CHF")

@Composable
private fun Finances(state: FinanceUiState) = FinanceScreen(
    FinanceState(AppUiState(isLoggedIn = true, currency = chf), ScopeUiState(), state),
    previewActions<FinanceActions>(),
    previewImageLoader(),
)

private fun m(v: Double) = Money.from(v)!!

/** An overview as the server sends it: three months of curve, a cost basis below it, a partial basis. */
private val overview = FinanceOverviewView(
    asOf = Instant.parse("2026-11-28T09:30:00Z"), currency = chf, pricesOldestAt = Instant.parse("2026-11-26T06:00:00Z"),
    cards = OverviewCardsView(m(1529.98), m(1863.9), m(333.92), 21.8, m(1968.94), m(1908.9), costPartial = true, valuePartial = true),
    positions = OverviewPositionsView(11, 4, 6, 1, 2, 0),
    excluded = OverviewExcludedView(m(438.96), m(45.0)),
    sections = OverviewSectionsView(SectionSumView(m(1929.94), m(1908.9)), SectionSumView(m(30.0), m(0.0)), SectionSumView(m(9.0), m(0.0))),
    priceRange = PriceRangeView(m(1611.25), m(1863.9), m(2240.4)),
    chart = OverviewChartView(
        "max",
        monthly = true,
        enoughHistory = true,
        points = listOf(
            ChartPointView(Instant.parse("2026-09-04T00:00:00Z"), m(1700.0), 0.0, 0.4),
            ChartPointView(Instant.parse("2026-10-31T00:00:00Z"), m(1800.0), 0.67, 0.6),
            ChartPointView(Instant.parse("2026-11-28T00:00:00Z"), m(1863.9), 1.0, 0.7278)
        ),
        xTicks = listOf(
            TimeTickView(Instant.parse("2026-10-01T00:00:00Z"), 0.3214, true),
            TimeTickView(Instant.parse("2026-11-01T00:00:00Z"), 0.6905, true)
        ),
        yTicks = listOf(ValueTickView(m(1500.0), 0.0), ValueTickView(m(1750.0), 0.5), ValueTickView(m(2000.0), 1.0)),
        referenceLine = ValueTickView(m(1529.98), 0.06),
        change = ChartChangeView(9.64, Instant.parse("2026-09-04T00:00:00Z"), m(1700.0), m(1863.9))
    ),
)

@Preview(name = "finances", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Preview(name = "finances-fr", widthDp = 411, heightDp = 891, locale = "fr-rCH")
@Preview(name = "finances-it", widthDp = 411, heightDp = 891, locale = "it-rCH")
@Composable
private fun FinancesPreview() = PreviewFrame { Finances(FinanceUiState(valuation = ValuationView(currency = chf), overview = overview)) }

/** The purchase price on the lowest tick, the curve just above it: the label must stand clear of both. */
private val purchaseAtBottom = overview.copy(
    chart = overview.chart.copy(
        points = listOf(
            ChartPointView(Instant.parse("2026-09-04T00:00:00Z"), m(1510.0), 0.0, 0.04),
            ChartPointView(Instant.parse("2026-10-31T00:00:00Z"), m(1540.0), 0.67, 0.16),
            ChartPointView(Instant.parse("2026-11-28T00:00:00Z"), m(1560.0), 1.0, 0.24)
        ),
        referenceLine = ValueTickView(m(1500.0), 0.0),
    ),
)

/** The purchase price on the highest tick and the curve ending right under it: the label goes below. */
private val purchaseAtTop = overview.copy(
    chart = overview.chart.copy(
        points = listOf(
            ChartPointView(Instant.parse("2026-09-04T00:00:00Z"), m(1800.0), 0.0, 0.6),
            ChartPointView(Instant.parse("2026-10-31T00:00:00Z"), m(1900.0), 0.67, 0.8),
            ChartPointView(Instant.parse("2026-11-28T00:00:00Z"), m(1980.0), 1.0, 0.96)
        ),
        referenceLine = ValueTickView(m(2000.0), 1.0),
    ),
)

@Preview(name = "finances-purchase-bottom", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun FinancesPurchaseBottomPreview() = PreviewFrame {
    Finances(FinanceUiState(valuation = ValuationView(currency = chf), overview = purchaseAtBottom))
}

@Preview(name = "finances-purchase-top", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun FinancesPurchaseTopPreview() = PreviewFrame {
    Finances(FinanceUiState(valuation = ValuationView(currency = chf), overview = purchaseAtTop))
}

@Preview(name = "finances-stored", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun FinancesStoredPreview() = PreviewFrame {
    Finances(
        FinanceUiState(
            valuation = ValuationView(currency = chf),
            overview = overview,
            overviewStored = true,
            overviewLoad = Load.Failure(ErrorClass.OFFLINE, Message.Text("Keine Verbindung zum Server"))
        )
    )
}

@Preview(name = "finances-without-valuation", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun FinancesEmptyPreview() = PreviewFrame { Finances(FinanceUiState()) }

@Preview(name = "finances-loading", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun FinancesLoadingPreview() = PreviewFrame { Finances(FinanceUiState(valuationLoad = Load.Loading)) }

@Preview(name = "finances-error", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun FinancesErrorPreview() = PreviewFrame(dark = true) {
    Finances(FinanceUiState(valuationLoad = Load.Failure(ErrorClass.SERVER, Message.Resource(R.string.err_server, listOf(500)))))
}

private val vouchers = listOf(
    VoucherView(
        1,
        "6061 2345 6789",
        pin = "4711",
        amount = Money.fromText("50.00")!!,
        currency = chf,
        hasPdf = true,
        createdAt = null,
        balanceCheckedAt = null
    ),
    VoucherView(
        2,
        "6061 9876 5432",
        pin = null,
        amount = Money.fromText("20.00")!!,
        currency = chf,
        hasPdf = false,
        createdAt = null,
        balanceCheckedAt = null
    ),
)

@Composable
private fun Vouchers(state: VoucherUiState) =
    VouchersPage(state, remember { SnackbarHostState() }, onBack = {}, onBalanceAll = {}, onExport = {}) { newValue, onNew ->
        VouchersCard(uiState = state, actions = object : VoucherCardActions {}, newValue = newValue, onNew = onNew)
    }

@Preview(name = "vouchers", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun VouchersPreview() = PreviewFrame { Vouchers(VoucherUiState(vouchers = vouchers)) }

@Preview(name = "vouchers-empty", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun VouchersEmptyPreview() = PreviewFrame { Vouchers(VoucherUiState()) }

@Preview(name = "vouchers-loading", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun VouchersLoadingPreview() = PreviewFrame { Vouchers(VoucherUiState(fetch = Load.Loading)) }
