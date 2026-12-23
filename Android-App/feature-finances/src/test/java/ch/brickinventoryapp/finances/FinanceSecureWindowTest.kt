package ch.brickinventoryapp.finances

import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.platform.LocalContext
import ch.brickinventoryapp.finances.ui.FinanceUiState
import ch.brickinventoryapp.finances.ui.screens.FinanceScreen
import ch.brickinventoryapp.finances.ui.screens.FinanceState
import ch.brickinventoryapp.finances.ui.viewmodel.FinanceActions
import ch.brickinventoryapp.model.data.ScopeFilter
import ch.brickinventoryapp.state.session.AppUiState
import ch.brickinventoryapp.state.ui.ScopeUiState
import ch.brickinventoryapp.ui.testing.createComposeRule
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import coil3.ImageLoader
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The finances tab keeps its values out of screenshots and screen recordings (FLAG_SECURE on the window) without
 * the „hide preview“ switch, and gives the window free again on leaving.
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   A  PrivacyShield() removed from FinanceScreen → red “the finances tab secures its window”
 *
 * Counter-checks (planned, verify in test phase):
 *   B  PrivacyShield's onDispose without giveFree → red “… and frees it on leaving”
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class FinanceSecureWindowTest {

    private object Idle : FinanceActions {
        override fun loadValuation() = Unit
        override fun loadOverview(period: String) = Unit
        override fun toggleFinanceCategory(category: String) = Unit
        override fun resetFinanceCategories() = Unit
        override fun setScope(view: ScopeFilter.View, value: String) = Unit
    }

    @get:Rule
    val compose = createComposeRule()

    private val activity = Robolectric.buildActivity(ComponentActivity::class.java).setup().get()
    private val visible = mutableStateOf(true)

    private fun secured() = activity.window.attributes.flags and WindowManager.LayoutParams.FLAG_SECURE != 0

    @Test
    fun `the finances tab secures its window and frees it on leaving`() {
        val images = ImageLoader.Builder(activity).build()
        compose.setContent {
            CompositionLocalProvider(LocalContext provides activity) {
                BrickInventoryManagerTheme {
                    if (visible.value) FinanceScreen(FinanceState(AppUiState(), ScopeUiState(), FinanceUiState()), Idle, images)
                }
            }
        }
        compose.waitForIdle()
        assertTrue("the finances tab secures its window", secured())
        visible.value = false
        compose.waitForIdle()
        assertFalse("… and frees it on leaving", secured())
    }
}
