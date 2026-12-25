package ch.brickinventoryapp.finances

import androidx.activity.ComponentActivity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.platform.LocalContext
import ch.brickinventoryapp.auth.AppLock
import ch.brickinventoryapp.finances.ui.FinanceUiState
import ch.brickinventoryapp.finances.ui.screens.FinanceScreen
import ch.brickinventoryapp.finances.ui.screens.FinanceState
import ch.brickinventoryapp.finances.ui.viewmodel.FinanceActions
import ch.brickinventoryapp.model.data.ScopeFilter
import ch.brickinventoryapp.state.session.AppUiState
import ch.brickinventoryapp.state.ui.ScopeUiState
import ch.brickinventoryapp.ui.testing.createComposeRule
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import ch.brickinventoryapp.uishell.auth.AppOverviewProtection
import coil3.ImageLoader
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The finances tab keeps its amounts out of the app overview from Android 13 on, also with the app lock off,
 * and the app lock turned off while it is shown does not show them again.
 *
 * Counter-checks (seen red):
 *   A  HiddenInRecents() removed from FinanceScreen → red “the finances tab hides its thumbnail”
 *   B  HiddenInRecents without its counter (always set on enter, clear on leave)
 *      → red “turning the lock off on the finances tab keeps the thumbnail hidden”
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class FinanceRecentsTest {

    /** Records the calls instead of handing them to the system service, which Robolectric doesn't replicate. */
    class OverviewProbe : ComponentActivity() {
        val preview = mutableListOf<Boolean>()
        override fun setRecentsScreenshotEnabled(enabled: Boolean) {
            preview += enabled
        }
    }

    private class Memory(var storedMinutes: Int) : AppLock.Store {
        override fun minutes() = storedMinutes
        override fun setMinutes(minutes: Int) { storedMinutes = minutes }
        override fun backgroundSince(): Long? = null
        override fun rememberBackground(since: Long?) = Unit
        override fun backgroundStart(): Int? = null
        override fun rememberBackgroundStart(start: Int?) = Unit
        override fun locked() = false
        override fun setLocked(on: Boolean) = Unit
    }

    private object Idle : FinanceActions {
        override fun loadValuation() = Unit
        override fun loadOverview(period: String) = Unit
        override fun toggleFinanceCategory(category: String) = Unit
        override fun resetFinanceCategories() = Unit
        override fun setScope(view: ScopeFilter.View, value: String) = Unit
    }

    @get:Rule
    val compose = createComposeRule()

    private val probe = Robolectric.buildActivity(OverviewProbe::class.java).setup().get()
    private val visible = mutableStateOf(true)

    private fun show(lock: AppLock? = null) {
        val images = ImageLoader.Builder(probe).build()
        compose.setContent {
            CompositionLocalProvider(LocalContext provides probe) {
                BrickInventoryManagerTheme {
                    if (lock != null) AppOverviewProtection(lock)
                    if (visible.value) {
                        FinanceScreen(FinanceState(AppUiState(), ScopeUiState(), FinanceUiState()), Idle, images)
                    }
                }
            }
        }
        compose.waitForIdle()
    }

    @Test
    fun `the finances tab hides its thumbnail and gives it back on leaving`() {
        show()
        assertEquals("the finances tab hides its thumbnail", listOf(false), probe.preview)
        visible.value = false
        compose.waitForIdle()
        assertEquals(listOf(false, true), probe.preview)
    }

    @Test
    fun `turning the lock off on the finances tab keeps the thumbnail hidden`() {
        val lock = AppLock({ 0L }, Memory(storedMinutes = 5), confirmWeaker = { next -> next() })
        show(lock)
        lock.setMinutes(0)
        compose.waitForIdle()
        assertEquals("turning the lock off on the finances tab keeps the thumbnail hidden", listOf(false), probe.preview)
    }
}
