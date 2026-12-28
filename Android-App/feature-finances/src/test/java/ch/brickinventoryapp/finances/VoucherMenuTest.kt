package ch.brickinventoryapp.finances

import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import ch.brickinventoryapp.finances.ui.BalanceRun
import ch.brickinventoryapp.finances.ui.VoucherUiState
import ch.brickinventoryapp.finances.ui.screens.VoucherCardActions
import ch.brickinventoryapp.finances.ui.screens.VoucherMenu
import ch.brickinventoryapp.finances.ui.screens.VouchersCard
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.VoucherView
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.testing.createAndroidComposeRule
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import ch.brickinventoryapp.uistate.Load
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * A voucher's menu leads to its actions: the balance only with a PIN, the PDF, editing and deleting, each for
 * that card (behind the device lock, here confirmed); the running balance pass can be cancelled, and the switch for empty cards reaches the account.
 *
 * Counter-checks (15.12.2026, each alone, then reverted):
 *   A  GuardedVoucherCard's queryBalance calling actions.openPdf → red „each entry of a card's menu …“
 *   B  the balance entry also without a PIN (`if (g.pin != null)` → `if (g.id > 0)`) → red „… the balance only with a PIN“
 *   C  BalanceRunRow with onClick = {} on cancel → red „the running pass can be cancelled …“
 *   D  the switch for empty cards with onToggle = {} → red: the same test
 *   E  VoucherMenu's export entry calling onBalanceAll → red „the page menu queries all balances …“
 *   F  EmptyOrError's button with onClick = {} → red „without vouchers the page's one step …“
 *   G  the form's onClose without cancelEdit() → red „cancelling an edit …“
 *   H  a missing number saves anyway (the NUMBER branch calls onSave) → red „save marks what is missing …“
 *   I  VouchersCard's onSave without actions.save → red: the same test
 *   J  the switch for empty cards shown whatever balanceLookupOff says → red “a server that asks LEGO for nothing …”
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class VoucherMenuTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val calls = mutableListOf<String>()

    private val actions = object : VoucherCardActions {
        override fun queryBalance(id: Int) {
            calls += "balance $id"
        }
        override fun openPdf(id: Int) {
            calls += "pdf $id"
        }
        override fun edit(id: Int) {
            calls += "edit $id"
        }
        override fun delete(id: Int) {
            calls += "delete $id"
        }
        override fun cancelBalanceRun() {
            calls += "cancel"
        }
        override fun setRemoveEmpty(on: Boolean) {
            calls += "remove empty $on"
        }
        override fun cancelEdit() {
            calls += "cancel edit"
        }
        override fun save(pdf: android.net.Uri?) {
            calls += "save $pdf"
        }
    }

    private fun text(id: Int) = compose.activity.getString(id)

    private fun voucher(id: Int, number: String, pin: String?) =
        VoucherView(id, number, pin, Money.fromText("25.00")!!, CurrencyCode.CHF, hasPdf = false, createdAt = null, balanceCheckedAt = null)

    private fun show(run: BalanceRun? = null) {
        val state = VoucherUiState(
            vouchers = listOf(voucher(1, "1111222233334444", "1234"), voucher(2, "5555666677778888", null)),
            balanceRun = run
        )
        compose.setContent { BrickInventoryManagerTheme { VouchersCard(state, actions, guard = { _, next -> next() }) } }
        compose.waitForIdle()
    }

    private fun menu(card: Int) = compose.onAllNodes(
        hasContentDescription(text(R.string.vouchers_cd_menu).substringBefore("%"), substring = true)
    )[card]

    @Test
    fun `each entry of a card's menu acts on that card, the balance only with a PIN`() {
        show()
        for ((entry, expected) in listOf(
            R.string.vouchers_menu_balance to "balance 1",
            R.string.vouchers_menu_pdf to "pdf 1",
            R.string.common_edit to "edit 1",
            R.string.common_delete to "delete 1",
        )) {
            menu(0).performClick()
            compose.onNodeWithText(text(entry)).performClick()
            assertEquals(expected, calls.last())
        }
        menu(1).performClick()
        compose.onNodeWithText(text(R.string.vouchers_menu_balance)).assertDoesNotExist()
        compose.onNodeWithText(text(R.string.vouchers_menu_pdf)).performClick()
        assertEquals("pdf 2", calls.last())
    }

    @Test
    fun `the running pass can be cancelled and the switch for empty cards reaches the account`() {
        show(BalanceRun(done = 0, total = 2, number = "1111"))
        compose.onNodeWithText(text(R.string.common_cancel)).performClick()
        compose.onNodeWithText(text(R.string.vouchers_remove_empty)).performClick()
        assertEquals(listOf("cancel", "remove empty true"), calls)
    }

    /** The PDF stays, so the menus are really open. */
    @Test
    fun `a server that asks LEGO for nothing leaves no balance query, no switch and no promise`() {
        var state by mutableStateOf(VoucherUiState(vouchers = listOf(voucher(1, "1111222233334444", "1234")), balanceLookupOff = true))
        compose.setContent {
            BrickInventoryManagerTheme {
                Column {
                    VoucherMenu(state, onBalanceAll = {}, onExport = {}, guard = { _, next -> next() })
                    VouchersCard(state, actions, guard = { _, next -> next() })
                }
            }
        }
        compose.onNodeWithText(text(R.string.vouchers_remove_empty)).assertDoesNotExist()
        menu(0).performClick()
        compose.onNodeWithText(text(R.string.vouchers_menu_balance)).assertDoesNotExist()
        compose.onNodeWithText(text(R.string.vouchers_menu_pdf)).performClick()
        compose.onNode(hasContentDescription(text(R.string.vouchers_menu_cd))).performClick()
        compose.onNodeWithText(text(R.string.vouchers_balance_all)).assertDoesNotExist()
        compose.onNodeWithText(text(R.string.vouchers_export)).performClick()

        compose.runOnIdle { state = VoucherUiState(fetch = Load.Data(Unit), balanceLookupOff = true) }
        compose.onNodeWithText(text(R.string.vouchers_empty_hint_no_query)).assertExists()
        compose.onNodeWithText(text(R.string.vouchers_empty_hint)).assertDoesNotExist()
    }

    @Test
    fun `the page menu queries all balances and opens the export behind the lock`() {
        val state = VoucherUiState(vouchers = listOf(voucher(1, "1111222233334444", "1234")))
        compose.setContent {
            BrickInventoryManagerTheme {
                VoucherMenu(state, onBalanceAll = { calls += "all" }, onExport = { calls += "export" }, guard = { _, next -> next() })
            }
        }
        compose.onNode(hasContentDescription(text(R.string.vouchers_menu_cd))).performClick()
        compose.onNodeWithText(text(R.string.vouchers_balance_all)).performClick()
        compose.onNode(hasContentDescription(text(R.string.vouchers_menu_cd))).performClick()
        compose.onNodeWithText(text(R.string.vouchers_export)).performClick()
        assertEquals(listOf("all", "export"), calls)
    }

    @Test
    fun `without vouchers the page's one step opens the form`() {
        var opened = false
        compose.setContent { BrickInventoryManagerTheme { VouchersCard(VoucherUiState(), actions, onNew = { opened = it }) } }
        compose.onNodeWithText(text(R.string.vouchers_add)).performClick()
        assertEquals(true, opened)
    }

    @Test
    fun `cancelling an edit closes the form and drops the edit`() {
        var open: Boolean? = null
        val state = VoucherUiState(vouchers = listOf(voucher(1, "1111222233334444", "1234")), edited = 1, number = "1111222233334444")
        compose.setContent { BrickInventoryManagerTheme { VouchersCard(state, actions, onNew = { open = it }) } }
        compose.onNodeWithText(text(R.string.common_cancel)).performClick()
        assertEquals(false, open)
        assertEquals(listOf("cancel edit"), calls)
    }

    @Test
    fun `save marks what is missing and sends only a complete form`() {
        var state by mutableStateOf(VoucherUiState())
        compose.setContent { BrickInventoryManagerTheme { VouchersCard(state, actions, newValue = true) } }
        compose.onNodeWithText(text(R.string.settings_save)).performClick()
        compose.onNodeWithText(text(R.string.vouchers_number_missing)).assertExists()
        assertEquals(emptyList<String>(), calls)

        state = VoucherUiState(number = "1111222233334444", amount = "25")
        compose.waitForIdle()
        compose.onNodeWithText(text(R.string.settings_save)).performClick()
        assertEquals(listOf("save null"), calls)
    }
}
