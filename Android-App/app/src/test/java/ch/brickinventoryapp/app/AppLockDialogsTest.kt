package ch.brickinventoryapp.app

import android.app.KeyguardManager
import android.content.Context
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.lifecycle.ViewModelProvider
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.ui.viewmodel.TrustViewModel
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.RuleChain
import org.junit.rules.TestRule
import org.junit.runner.Description
import org.junit.runner.RunWith
import org.junit.runners.model.Statement
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowSystemClock
import java.time.Duration

/**
 * With the app lock standing, MainActivity composes no dialog: a dialog is a window of its own and would lie
 * above the lock screen. After unlocking the same question stands again. Started with the real application;
 * the device has a secure lock, so the Keystore-less unlock under Robolectric leaves the app locked.
 *
 * Counter-check (seen red): TrustDialogs() moved back out of LockGate in MainActivity
 *   → red “locked, the dialog window is gone”.
 */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "w411dp-h891dp-port")
class AppLockDialogsTest {

    private val ctx: Context = ApplicationProvider.getApplicationContext()
    private val compose = createAndroidComposeRule<MainActivity>()

    /** Before the activity starts: the app lock asks for a secure device lock. */
    private val secureDevice = TestRule { base, _: Description ->
        object : Statement() {
            override fun evaluate() {
                shadowOf(ctx.getSystemService(KeyguardManager::class.java)).setIsDeviceSecure(true)
                base.evaluate()
            }
        }
    }

    @get:Rule
    val rules: RuleChain = RuleChain.outerRule(secureDevice).around(compose)

    private fun shows(text: Int): Boolean {
        compose.waitForIdle()
        return compose.onAllNodesWithText(ctx.getString(text)).fetchSemanticsNodes().isNotEmpty()
    }

    @Test
    fun `locked, no dialog stands above the lock screen`() {
        val lock = compose.activity.appLock
        val trust = ViewModelProvider(compose.activity)[TrustViewModel::class.java]
        // A fresh install with a secure device may start locked; the test starts from an unlocked app.
        compose.runOnUiThread {
            lock.unlocked()
            trust.userCa.requests()
        }
        assertTrue("the question is open", shows(R.string.user_ca_question_title))

        compose.runOnUiThread {
            lock.setMinutes(1)
            lock.inBackground()
            ShadowSystemClock.advanceBy(Duration.ofMinutes(2))
            lock.inForeground()
        }
        assertTrue("the lock screen stands", shows(R.string.app_lock_locked))
        assertFalse("locked, the dialog window is gone", shows(R.string.user_ca_question_title))

        compose.runOnUiThread { lock.unlocked() }
        assertTrue("unlocked, the same question stands again", shows(R.string.user_ca_question_title))
    }
}
