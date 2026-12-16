package ch.brickinventoryapp.app

import android.content.Context
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.lifecycle.ViewModelProvider
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.ui.viewmodel.TrustViewModel
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The yes to user CAs counts only after the step guard: on a device without a screen lock that is its follow-up
 * question, which must be answered before the CAs are trusted. Started with the real MainActivity.
 *
 * Counter-check (seen red): `onYes = trust.userCa::confirm` in MainActivity again
 *   → red “the yes alone does not turn them on”.
 */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "w411dp-h891dp-port")
class UserCaConfirmationTest {

    private val ctx: Context = ApplicationProvider.getApplicationContext()

    @get:Rule
    val compose = createAndroidComposeRule<MainActivity>()

    private fun shows(text: Int): Boolean {
        compose.waitForIdle()
        return compose.onAllNodesWithText(ctx.getString(text)).fetchSemanticsNodes().isNotEmpty()
    }

    @Test
    fun `user CAs turn on only after the step guard`() {
        val trust = ViewModelProvider(compose.activity)[TrustViewModel::class.java]
        compose.runOnUiThread { trust.userCa.requests() }
        compose.onNodeWithText(ctx.getString(R.string.user_ca_question_yes)).performClick()

        assertFalse("the yes alone does not turn them on", trust.userCa.enabled.value)
        assertTrue("the step guard asks", shows(R.string.step_without_lock_title))

        compose.onNodeWithText(ctx.getString(R.string.step_without_lock_next)).performClick()
        compose.waitForIdle()
        assertTrue("confirmed, they are on", trust.userCa.enabled.value)
        assertFalse(shows(R.string.user_ca_question_title))
    }
}
