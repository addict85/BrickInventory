package ch.brickinventoryapp.app

import androidx.compose.material3.SnackbarHostState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import ch.brickinventoryapp.contract.mapping.asView
import ch.brickinventoryapp.contract.testing.testVoucher
import ch.brickinventoryapp.finances.ui.VoucherUiState
import ch.brickinventoryapp.finances.ui.screens.VoucherCardActions
import ch.brickinventoryapp.finances.ui.screens.VouchersCard
import ch.brickinventoryapp.finances.ui.screens.VouchersPage
import ch.brickinventoryapp.model.domain.CurrencyCode

/**
 * Two vouchers, one with PIN and balance, one without — the two row forms — on their page, for
 * the app's rules over every screen. The page itself gets its ViewModel via Hilt.
 */
@Composable
internal fun Vouchers() {
    val vouchers = VoucherUiState(
        vouchers = listOf(
            testVoucher(id = 1, number = "6061 2345 6789", pin = "4711", amount = 50.0, currency = CurrencyCode("CHF")).asView(),
            testVoucher(id = 2, number = "6061 9876 5432", amount = 20.0, currency = CurrencyCode("CHF")).asView()
        )
    )
    VouchersPage(vouchers, remember { SnackbarHostState() }, onBack = {}, onBalanceAll = {}, exportOn = {}) { newValue, onNew ->
        VouchersCard(uiState = vouchers, actions = object : VoucherCardActions {}, newValue = newValue, onNew = onNew)
    }
}
