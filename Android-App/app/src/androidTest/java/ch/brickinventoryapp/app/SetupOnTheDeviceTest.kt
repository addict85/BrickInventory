package ch.brickinventoryapp.app

import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performImeAction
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
 *
 * Counter-checks (no emulator here; the same assertions measured on SetupScreen under Robolectric,
 * 30.11.2026, each on its own):
 *   A  in AddressCard `enabled = url.isNotBlank() && error == null` → `enabled = url.isNotBlank()`
 *      → red at „http://brick.example.org“ (Continue enabled)
 *   B  NetworkPolicy.DEVELOPMENT_HOSTS without "10.0.2.2" → red at the emulator host (Continue
 *      disabled, the plain-text message shown)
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

        // The message waits for the keyboard's Done (or leaving the field); Continue is off right away.
        field.performTextReplacement("http://brick.example.org")
        next.assertIsNotEnabled()
        field.performImeAction()
        compose.onNodeWithText(refused, useUnmergedTree = true).assertExists()

        // Debug builds may speak http to the host machine (NetworkPolicy.DEVELOPMENT_HOSTS).
        field.performTextReplacement("http://10.0.2.2:3000")
        compose.onNodeWithText(refused, useUnmergedTree = true).assertDoesNotExist()
        next.assertIsEnabled()

        // Without a scheme the address counts as https.
        field.performTextReplacement("brick.example.org")
        next.assertIsEnabled()
    }

    private companion object {
        /** Cold start with splash screen and Hilt on a software-rendered emulator. */
        const val START_MS = 30_000L
    }
}
