package ch.brickinventoryapp.app

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextReplacement
import ch.brickinventoryapp.resources.R
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import androidx.test.ext.junit.runners.AndroidJUnit4

/**
 * The real app on a fresh install (Hilt, DataStore and the debug network rules as shipped): it
 * opens server setup, refuses an unencrypted address and lets the debug build reach the
 * emulator's host. Nothing is saved, so the other device tests still start without a server.
 * „Weiter“ stays tappable on a wrong address (it then names the fault at the field), so the
 * test taps it and checks that setup stays open instead of reading its enabled state.
 *
 * Counter-checks (planned, verify in test phase on a device):
 *   A  in SetupScreen.save() the addressError check removed → red at „http://brick.example.org“
 *      (setup leaves for the server check; the subtitle is gone)
 *   B  NetworkPolicy.DEVELOPMENT_HOSTS without "10.0.2.2" → red at the emulator host (the
 *      plain-text message still shown)
 */
@RunWith(AndroidJUnit4::class)
class SetupOnTheDeviceTest {

    @get:Rule
    val compose = createAndroidComposeRule<MainActivity>()

    private val ctx get() = compose.activity

    @Test
    fun setupRefusesPlainHttpAndAcceptsTheEmulatorHost() {
        compose.waitUntil(START_MS) {
            compose.onAllNodes(hasText(ctx.getString(R.string.setup_subtitle))).fetchSemanticsNodes().isNotEmpty()
        }
        val field = compose.onNode(hasSetTextAction() and hasText(ctx.getString(R.string.setup_url_label)))
        val next = compose.onNode(hasText(ctx.getString(R.string.setup_continue)) and hasClickAction())
        val refused = ctx.getString(R.string.setup_plaintext_declined)

        // The message waits for the keyboard's Done (or leaving the field or „Weiter“).
        field.performTextReplacement("http://brick.example.org")
        field.performImeAction()
        compose.onNodeWithText(refused, useUnmergedTree = true).assertExists()
        // The click action itself: the button may sit below the keyboard or the fold.
        next.performSemanticsAction(SemanticsActions.OnClick)
        compose.waitForIdle()
        compose.onNodeWithText(refused, useUnmergedTree = true).assertExists()
        compose.onNode(hasText(ctx.getString(R.string.setup_subtitle))).assertExists()

        // Debug builds may speak http to the host machine (NetworkPolicy.DEVELOPMENT_HOSTS).
        field.performTextReplacement("http://10.0.2.2:3000")
        compose.onNodeWithText(refused, useUnmergedTree = true).assertDoesNotExist()

        // Without a scheme the address counts as https.
        field.performTextReplacement("brick.example.org")
        compose.onNodeWithText(refused, useUnmergedTree = true).assertDoesNotExist()
    }

    private companion object {
        /** Cold start with splash screen and Hilt on a software-rendered emulator. */
        const val START_MS = 30_000L
    }
}
