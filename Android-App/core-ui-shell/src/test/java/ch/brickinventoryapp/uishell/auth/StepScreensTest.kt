package ch.brickinventoryapp.uishell.auth

import android.app.KeyguardManager
import androidx.activity.ComponentActivity
import androidx.compose.material3.Text
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import ch.brickinventoryapp.auth.AppLock
import ch.brickinventoryapp.auth.StepGuard
import ch.brickinventoryapp.auth.WithoutLock
import ch.brickinventoryapp.model.step.StepAction
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.testing.createAndroidComposeRule
import ch.brickinventoryapp.ui.util.LocalSdkLevel
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

/**
 * The screens of core-auth's decisions, in this module: the step lock shows its content only after a
 * confirmation, asks on its own once and with the action it guards; the warning without a screen lock
 * goes on or stops; the lock screen asks on appearing and on the button; the copy warning stands only
 * below Android 13; the app lock's choice names why it is off without a screen lock.
 *
 * Counter-checks (seen red, each in the test it names):
 *   A  in StepLock `if (unlocked) content()` → always `content()` → red “the step lock shows its content only …”
 *   B  in SecretCopyWarning the early `return` dropped → red “the copy warning stands only below Android 13”
 *   C  (16.12.2026) in AppLockChoice `possible` always true → red “without a screen lock the choice says so …”
 */
@RunWith(RobolectricTestRunner::class)
class StepScreensTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private fun text(id: Int) = compose.activity.getString(id)

    /** Remembers each question; [answer] lets the last one through. */
    private class AskingGuard : StepGuard {
        val asked = mutableListOf<Pair<String, StepAction>>()
        private var next: (() -> Unit)? = null
        override fun confirm(reason: String, next: () -> Unit) = confirm(reason, StepAction.LOCAL, next)
        override fun confirm(reason: String, action: StepAction, next: () -> Unit) {
            asked += reason to action
            this.next = next
        }
        fun answer() = next?.invoke()
    }

    @Test
    fun `the step lock shows its content only after confirming, asks on its own with the action it guards`() {
        val guard = AskingGuard()
        val action = StepAction.VOUCHER
        compose.setContent { StepLock("PIN zeigen", guard, action) { Text("geheim") } }
        compose.waitForIdle()

        assertEquals(listOf("PIN zeigen" to action), guard.asked)
        compose.onNodeWithText("geheim").assertDoesNotExist()
        compose.onNodeWithText(text(R.string.step_unlock)).performClick()
        assertEquals("the button asks again", 2, guard.asked.size)

        guard.answer()
        compose.waitForIdle()
        compose.onNodeWithText("geheim").assertExists()
        compose.onNodeWithText(text(R.string.step_unlock)).assertDoesNotExist()
    }

    @Test
    fun `continuing without a lock runs the step, cancelling drops it`() {
        val withoutLock = WithoutLock()
        var ran = 0
        compose.setContent { WithoutLockWarning(withoutLock) }

        withoutLock.question("Codes zeigen") { ran++ }
        compose.waitForIdle()
        compose.onNodeWithText(text(R.string.step_without_lock_title)).assertExists()
        compose.onNodeWithText(text(R.string.step_without_lock_next)).performClick()
        compose.waitForIdle()
        assertEquals(1, ran)
        assertNull(withoutLock.waiting.value)

        withoutLock.question("Codes zeigen") { ran++ }
        compose.waitForIdle()
        compose.onNodeWithText(text(R.string.common_cancel)).performClick()
        compose.waitForIdle()
        assertEquals("cancelled: the step does not run", 1, ran)
        compose.onNodeWithText(text(R.string.step_without_lock_title)).assertDoesNotExist()
    }

    @Test
    fun `the lock screen asks when it appears and on its button`() {
        var asked = 0
        compose.setContent { AppLockScreen { asked++ } }
        compose.waitForIdle()
        assertEquals(1, asked)
        compose.onNodeWithText(text(R.string.app_lock_unlock)).performClick()
        assertEquals(2, asked)
    }

    @Test
    fun `the copy warning stands only below Android 13`() {
        val level = mutableIntStateOf(32)
        compose.setContent { CompositionLocalProvider(LocalSdkLevel provides level.intValue) { SecretCopyWarning() } }
        compose.waitForIdle()
        compose.onNodeWithText(text(R.string.secret_copy_warning)).assertExists()
        level.intValue = 33
        compose.waitForIdle()
        compose.onNodeWithText(text(R.string.secret_copy_warning)).assertDoesNotExist()
    }

    private class Minutes(var stored: Int) : AppLock.Store {
        override fun minutes() = stored
        override fun setMinutes(minutes: Int) { stored = minutes }
        override fun backgroundSince(): Long? = null
        override fun rememberBackground(since: Long?) = Unit
        override fun backgroundStart(): Int? = null
        override fun rememberBackgroundStart(start: Int?) = Unit
        override fun locked() = false
        override fun setLocked(on: Boolean) = Unit
    }

    @Test
    fun `without a screen lock the choice says so and stays off, with one it explains the lock`() {
        val keyguard = shadowOf(compose.activity.getSystemService(KeyguardManager::class.java))
        keyguard.setIsDeviceSecure(false)
        val secure = mutableIntStateOf(0)
        compose.setContent {
            // Keyed so the choice reads the keyguard anew after the switch below.
            key(secure.intValue) { AppLockChoice(AppLocks(AppLock({ 0L }, Minutes(0)))) }
        }
        compose.waitForIdle()
        compose.onNodeWithText(text(R.string.app_lock_without_screen_lock)).assertExists()
        compose.onNodeWithText(text(R.string.app_lock_title)).assertIsNotEnabled()

        keyguard.setIsDeviceSecure(true)
        secure.intValue = 1
        compose.waitForIdle()
        compose.onNodeWithText(text(R.string.app_lock_hint)).assertExists()
        compose.onNodeWithText(text(R.string.app_lock_without_screen_lock)).assertDoesNotExist()
    }
}
