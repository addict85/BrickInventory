package ch.brickinventoryapp.finances.ui.screens

import androidx.compose.material3.SnackbarHostState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.tooling.preview.Preview
import ch.brickinventoryapp.finances.ui.FinanceUiState
import ch.brickinventoryapp.finances.ui.VoucherUiState
import ch.brickinventoryapp.finances.ui.viewmodel.FinanceActions
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.ValuationView
import ch.brickinventoryapp.model.domain.VoucherView
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.session.AppUiState
import ch.brickinventoryapp.state.ui.ScopeUiState
import ch.brickinventoryapp.ui.preview.PreviewFrame
import ch.brickinventoryapp.ui.preview.previewActions
import ch.brickinventoryapp.ui.preview.previewImageLoader
import ch.brickinventoryapp.uistate.ErrorClass
import ch.brickinventoryapp.uistate.Load

// Finances and vouchers in their main states; Roborazzi photographs every preview
// (build-logic, PreviewScreenshotConvention).

private val chf = CurrencyCode("CHF")

@Composable
private fun Finances(state: FinanceUiState) = FinanceScreen(
    FinanceState(AppUiState(isLoggedIn = true, currency = chf), ScopeUiState(), state),
    previewActions<FinanceActions>(), previewImageLoader(),
)

@Preview(name = "finances", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun FinancesPreview() = PreviewFrame { Finances(FinanceUiState(valuation = ValuationView(currency = chf))) }

@Preview(name = "finances-without-valuation", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun FinancesEmptyPreview() = PreviewFrame { Finances(FinanceUiState()) }

@Preview(name = "finances-loading", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun FinancesLoadingPreview() = PreviewFrame { Finances(FinanceUiState(valuationLoad = Load.Loads)) }

@Preview(name = "finances-error", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun FinancesErrorPreview() = PreviewFrame(dark = true) {
    Finances(FinanceUiState(valuationLoad = Load.Failure(ErrorClass.SERVER, Message.Text("Serverfehler (500)"))))
}

private val vouchers = listOf(
    VoucherView(1, "6061 2345 6789", pin = "4711", amount = Money.fromText("50.00")!!, currency = chf,
        hasPdf = true, createdAt = null, balanceCheckedAt = null),
    VoucherView(2, "6061 9876 5432", pin = null, amount = Money.fromText("20.00")!!, currency = chf,
        hasPdf = false, createdAt = null, balanceCheckedAt = null),
)

@Composable
private fun Vouchers(state: VoucherUiState) =
    VouchersPage(state, remember { SnackbarHostState() }, onBack = {}, onBalanceAll = {}, exportOn = {}) { newValue, onNew ->
        VouchersCard(condition = state, actions = object : VoucherCardActions {}, newValue = newValue, onNew = onNew)
    }

@Preview(name = "vouchers", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun VouchersPreview() = PreviewFrame { Vouchers(VoucherUiState(vouchers = vouchers)) }

@Preview(name = "vouchers-empty", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun VouchersEmptyPreview() = PreviewFrame { Vouchers(VoucherUiState()) }

@Preview(name = "vouchers-loading", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun VouchersLoadingPreview() = PreviewFrame { Vouchers(VoucherUiState(fetch = Load.Loads)) }
