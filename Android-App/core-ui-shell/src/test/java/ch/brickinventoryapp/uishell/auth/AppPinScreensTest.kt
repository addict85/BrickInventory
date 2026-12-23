package ch.brickinventoryapp.uishell.auth

import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import ch.brickinventoryapp.auth.AppLock
import ch.brickinventoryapp.auth.AppPinMode
import ch.brickinventoryapp.model.util.PinOutcome
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.testing.createAndroidComposeRule
import kotlinx.coroutines.flow.MutableStateFlow
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * The app PIN's screens: the lock screen sends what was typed (digits only) and words the outcome, guards its
 * window, and settings offer the PIN where no screen lock exists (Robolectric's default).
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   A  PinField without the digit filter → red “the lock screen sends only digits …”
 *   F  AppPinDialog turning off with the empty second field → red “turning off asks for the current PIN …”
 *
 * Counter-checks (planned, verify in test phase):
 *   B  pinMessage() returning null for Wrong → red “… and says how many tries are left”
 *   C  PrivacyShield removed from AppPinLockScreen → red “the lock screen guards its window”
 *   D  AppLockChoice without the AppPinChoice line → red “without a screen lock settings offer the PIN”
 *   E  AppPinDialog calling turnOn with the first entry twice → red “turning on sends both entries”
 */
@RunWith(RobolectricTestRunner::class)
class AppPinScreensTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private fun text(id: Int) = compose.activity.getString(id)

    private class FakePin(private val answer: PinOutcome) : AppPinMode {
        val tried = mutableListOf<String>()
        val turnedOn = mutableListOf<Pair<String, String>>()
        val turnedOff = mutableListOf<String>()
        override val enabled = MutableStateFlow(false)
        override val locked = MutableStateFlow(true)
        override suspend fun unlock(pin: String): PinOutcome = answer.also { tried += pin }
        override suspend fun turnOn(pin: String, repeated: String): PinOutcome = PinOutcome.Ok.also { turnedOn += pin to repeated }
        override suspend fun turnOff(pin: String): PinOutcome = PinOutcome.Ok.also { turnedOff += pin }
        override fun lockNow() = Unit
    }

    @Test
    fun `the lock screen sends only digits and says how many tries are left`() {
        val pin = FakePin(PinOutcome.Wrong(7))
        compose.setContent { AppPinLockScreen(pin) }
        compose.onNode(hasSetTextAction()).performTextInput("12a3 456")
        compose.onNode(hasText(text(R.string.app_pin_unlock)) and hasClickAction()).performClick()
        compose.waitForIdle()
        assertEquals(listOf("123456"), pin.tried)
        val message = compose.activity.resources.getQuantityString(R.plurals.app_pin_wrong, 7, 7)
        compose.onNodeWithText(message).assertExists()
    }

    @Test
    fun `the lock screen guards its window`() {
        compose.setContent { AppPinLockScreen(FakePin(PinOutcome.Ok)) }
        compose.waitForIdle()
        val flags = compose.activity.window.attributes.flags
        assertTrue(flags and WindowManager.LayoutParams.FLAG_SECURE != 0)
    }

    @Test
    fun `without a screen lock settings offer the PIN, turning on sends both entries`() {
        val pin = FakePin(PinOutcome.Ok)
        compose.setContent {
            CompositionLocalProvider(LocalAppPin provides pin) { AppLockChoice(AppLock({ 0L }, Minutes())) }
        }
        compose.onNode(hasText(text(R.string.app_pin_title)) and hasClickAction()).performClick()
        compose.waitForIdle()
        val fields = compose.onAllNodes(hasSetTextAction())
        fields[0].performTextInput("482913")
        fields[1].performTextInput("482914")
        compose.onNode(hasText(text(R.string.app_pin_set)) and hasClickAction()).performClick()
        compose.waitForIdle()
        assertEquals(listOf("482913" to "482914"), pin.turnedOn)
    }

    @Test
    fun `turning off asks for the current PIN and sends it`() {
        val pin = FakePin(PinOutcome.Ok).apply { enabled.value = true }
        compose.setContent {
            CompositionLocalProvider(LocalAppPin provides pin) { AppLockChoice(AppLock({ 0L }, Minutes())) }
        }
        compose.onNode(hasText(text(R.string.app_pin_title)) and hasClickAction()).performClick()
        compose.waitForIdle()
        compose.onNode(hasSetTextAction()).performTextInput("482913")
        compose.onNode(hasText(text(R.string.app_pin_remove)) and hasClickAction()).performClick()
        compose.waitForIdle()
        assertEquals(listOf("482913"), pin.turnedOff)
    }

    /** An app lock store that keeps everything in memory. */
    private class Minutes : AppLock.Store {
        override fun minutes() = 0
        override fun setMinutes(minutes: Int) = Unit
        override fun backgroundSince(): Long? = null
        override fun rememberBackground(since: Long?) = Unit
        override fun backgroundStart(): Int? = null
        override fun rememberBackgroundStart(start: Int?) = Unit
        override fun locked() = false
        override fun setLocked(on: Boolean) = Unit
    }
}
