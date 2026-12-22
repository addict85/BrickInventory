package ch.brickinventoryapp.finances

import androidx.compose.material3.SnackbarHostState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.lifecycle.SavedStateHandle
import ch.brickinventoryapp.contract.mapping.asView
import ch.brickinventoryapp.contract.testing.testVoucher
import ch.brickinventoryapp.datacollection.account.testing.testAccountRepository
import ch.brickinventoryapp.datacollection.testing.testFinancesRepository
import ch.brickinventoryapp.datacollection.testing.testVouchersRepository
import ch.brickinventoryapp.dataremote.testing.InMemoryChartPeriod
import ch.brickinventoryapp.dataremote.testing.testPasskeyOrigin
import ch.brickinventoryapp.finances.ui.VoucherUiState
import ch.brickinventoryapp.finances.ui.screens.VoucherCardActions
import ch.brickinventoryapp.finances.ui.screens.VouchersCard
import ch.brickinventoryapp.finances.ui.screens.VouchersPage
import ch.brickinventoryapp.finances.ui.viewmodel.FinanceViewModel
import ch.brickinventoryapp.finances.ui.viewmodel.VoucherViewModel
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.state.testing.SampleWorld
import ch.brickinventoryapp.state.testing.shown
import ch.brickinventoryapp.state.ui.viewmodel.Texts
import ch.brickinventoryapp.ui.testing.driveUntil

/** The sample world with the finance ViewModels, as the app's photos had them. */
internal class FinancesWorld(texts: Texts) : SampleWorld(texts) {
    fun finances() = t.track(
        FinanceViewModel(
            t.area(),
            t.changes,
            testFinancesRepository(t.api),
            SavedStateHandle(),
            InMemoryChartPeriod()
        )
    ).shown { it.financeState }

    fun vouchers() = t.track(
        VoucherViewModel(
            testVouchersRepository(t.api),
            texts,
            noFiles,
            t.messages,
            testAccountRepository(t.api),
            SavedStateHandle(),
            t.session,
            testPasskeyOrigin()
        )
    )

    /** Drives the main looper until the world rests: it answers in ticks, the images load there too. */
    fun settle(name: String, ready: () -> Boolean, condition: () -> Any?) =
        driveUntil(name, requests = { paths.requests.size }, condition = condition, ready = ready)
}

/**
 * Two vouchers, one with PIN and balance, one without — the two row forms — on their page with a
 * menu in the bar and the floating button for creating. The page itself gets its ViewModel via Hilt.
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
