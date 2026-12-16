package ch.brickinventoryapp.uiauth

import androidx.activity.ComponentActivity
import androidx.compose.material3.Text
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import ch.brickinventoryapp.auth.StepGuard
import ch.brickinventoryapp.auth.WithoutLock
import ch.brickinventoryapp.model.step.StepAction
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.util.LocalSdkLevel
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * The screens of core-auth's decisions, in this module: the step lock shows its content only after a
 * confirmation, asks on its own once and with the action it guards; the warning without a screen lock
 * goes on or stops; the lock screen asks on appearing and on the button; the copy warning stands only
 * below Android 13.
 *
 * Counter-checks (seen red, each in the test it names):
 *   A  in StepLock `if (unlocked) content()` → always `content()` → red “the step lock shows its content only …”
 *   B  in SecretCopyWarning the early `return` dropped → red “the copy warning stands only below Android 13”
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
}
