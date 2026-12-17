package ch.brickinventoryapp.finances

import android.content.Context
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.finances.ui.FinanceUiState
import ch.brickinventoryapp.finances.ui.screens.FinanceScreen
import ch.brickinventoryapp.finances.ui.screens.FinanceState
import ch.brickinventoryapp.finances.ui.viewmodel.FinanceActions
import ch.brickinventoryapp.model.data.ScopeFilter
import ch.brickinventoryapp.model.domain.MemberView
import ch.brickinventoryapp.model.domain.ValuationView
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.session.AppUiState
import ch.brickinventoryapp.state.ui.ScopeUiState
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import coil3.ImageLoader
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The finances tab passes what the user does to its actions: loading prices from the empty state,
 * the account filter of a household and the category chips above the rows.
 *
 * Counter-checks (15.12.2026, each alone, then reverted):
 *   A  refresh() without loadOverview → red “without prices the one button …”
 *   B  the scope row passes ScopeFilter.View.GALLERY → red “a household picks …”
 *   C  the category chip's toggleOn does nothing → red “the chips above the rows …”
 */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "de-rCH-w420dp-h900dp")
class FinanceScreenActionsTest {

    @get:Rule
    val compose = createComposeRule()

    private val ctx: Context = ApplicationProvider.getApplicationContext()

    private val calls = mutableListOf<String>()

    private val actions = object : FinanceActions {
        override fun loadValuation() {
            calls += "valuation"
        }
        override fun loadOverview(period: String) {
            calls += "overview $period"
        }
        override fun toggleFinanceCategory(category: String) {
            calls += "toggle $category"
        }
        override fun resetFinanceCategories() {
            calls += "all"
        }
        override fun setScope(view: ScopeFilter.View, value: String) {
            calls += "scope $view $value"
        }
    }

    private fun show(finance: FinanceUiState, members: List<MemberView> = emptyList()) {
        val images = ImageLoader.Builder(ctx).build()
        compose.setContent {
            BrickInventoryManagerTheme {
                FinanceScreen(FinanceState(AppUiState(), ScopeUiState(householdMembers = members), finance), actions, images)
            }
        }
        compose.waitForIdle()
    }

    @Test
    fun `without prices the one button loads valuation and overview of the period`() {
        show(FinanceUiState(period = "year"))
        compose.onNodeWithText(ctx.getString(R.string.finance_load_prices)).performClick()
        assertEquals(listOf("valuation", "overview year"), calls)
    }

    @Test
    fun `a household picks the account for the finances view`() {
        show(FinanceUiState(valuation = ValuationView()), listOf(MemberView(1, "anna", isSelf = true), MemberView(2, "ben")))
        compose.onNodeWithText(ctx.getString(R.string.household_scope_all)).performClick()
        compose.onNode(hasText("ben", substring = true)).performClick()
        assertEquals(1, calls.size)
        assert(calls.single().startsWith("scope ${ScopeFilter.View.FINANCE} ")) { calls.toString() }
    }

    @Test
    fun `the chips above the rows filter by kind and reset to all`() {
        show(FinanceUiState(valuation = ValuationView(), categories = setOf("sets")))
        compose.onNodeWithText(ctx.getString(R.string.finance_filter_parts)).performClick()
        compose.onNodeWithText(ctx.getString(R.string.finance_filter_all)).performClick()
        assertEquals(listOf("toggle parts", "all"), calls)
    }
}
