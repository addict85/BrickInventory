package ch.brickinventoryapp.app

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.fragment.app.FragmentActivity
import ch.brickinventoryapp.auth.DevicesStepProtection
import ch.brickinventoryapp.model.util.EnrollmentWatch
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.testing.createAndroidComposeRule
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import ch.brickinventoryapp.uishell.auth.WithoutLockWarning
import kotlinx.coroutines.Dispatchers
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner

/**
 * A device without a screen lock: voucher PIN, recovery codes
 * and management no longer open silently there, the app first says that they are
 * unprotected. Robolectric by itself reports no secured device.
 *
 * Counter-check:
 *   A  in DevicesStepProtection.confirm() without lock again `next()`
 * instead of `withoutLock.question(…)` → red “without a screen lock the step guard warns
 * …” (the step went on silently)
 */
@RunWith(RobolectricTestRunner::class)
class WithoutLockTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val unchanged = object : EnrollmentWatch {
        override fun changed() = false
        override fun confirmed() = Unit
    }

    @Test
    fun `without a screen lock the step guard warns instead of silently letting through`() {
        val activity = Robolectric.buildActivity(FragmentActivity::class.java).setup().get()
        val protection = DevicesStepProtection(activity, Dispatchers.Unconfined, enrollment = unchanged) { "" }
        var next = 0
        compose.runOnUiThread { protection.confirm("Gutschein-PIN anzeigen") { next++ } }
        assertEquals("without a lock the step silently went on", 0, next)

        compose.setContent { BrickInventoryManagerTheme { WithoutLockWarning(protection.withoutLock) } }
        compose.onNodeWithText("Gutschein-PIN anzeigen", substring = true).assertExists()
        compose.onNodeWithText(compose.activity.getString(R.string.common_cancel)).performClick()
        compose.waitForIdle()
        assertEquals("cancel lets nothing through", 0, next)
        assertNull(protection.withoutLock.waiting.value)

        compose.runOnUiThread { protection.confirm("Gutschein-PIN anzeigen") { next++ } }
        compose.onNodeWithText(compose.activity.getString(R.string.step_without_lock_next)).performClick()
        compose.waitForIdle()
        assertEquals("continuing unprotected performs the step", 1, next)

        compose.runOnUiThread { protection.confirm("Verwaltung öffnen") { next++ } }
        assertEquals("the yes counts as a confirmation until the deadline", 2, next)
    }
}
