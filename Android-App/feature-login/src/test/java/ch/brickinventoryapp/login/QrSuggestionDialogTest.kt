package ch.brickinventoryapp.login

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import ch.brickinventoryapp.login.ui.QrLoginPayload
import ch.brickinventoryapp.login.ui.screens.QrSuggestionDialog
import ch.brickinventoryapp.network.util.NetworkAddressRules
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.util.Base64

/**
 * The dialog after a scanned code: the destination stands out highlighted, and
 * „Übernehmen“ only works after the checkbox „Ja, <host> ist mein Server“.
 *
 * Counter-check (Robolectric, measurable only in the CI, measured red as patches):
 *   (a) the button free again without the checkbox → red “taken over only after the yes …”
 *       (patch qr-dialog-without-yes)
 *   (b) the line for a code with only `leaf` removed → red "a code that pins the server says so …";
 *       PermanentTrust shown regardless of newTrust → red "an address already pinned gets no trust sentence"
 */
@RunWith(RobolectricTestRunner::class)
class QrSuggestionDialogTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val ctx get() = compose.activity

    @Test
    fun `it is taken over only after the yes to the named server`() {
        var adopted = 0
        compose.setContent {
            BrickInventoryManagerTheme {
                QrSuggestionDialog(
                    suggestion = QrLoginPayload("https://brick.example.org", "bim:abc"),
                    currentUrl = "",
                    development = false,
                    previousPin = { _, _ -> null },
                    mustTypeIn = { _, _ -> false },
                    newTrust = { _, _, _ -> false },
                    onCancel = {},
                    onAdopt = { adopted++ },
                    addresses = NetworkAddressRules
                )
            }
        }
        compose.waitForIdle()
        val button = compose.onNodeWithText(ctx.getString(R.string.setup_qr_adopt))
        button.assertIsNotEnabled()
        compose.onNodeWithText(ctx.getString(R.string.setup_qr_target_confirm, "brick.example.org"))
            .performScrollTo().performClick()
        button.assertIsEnabled().performClick()
        assertEquals(1, adopted)
    }

    private fun show(suggestion: QrLoginPayload, newTrust: Boolean) {
        compose.setContent {
            BrickInventoryManagerTheme {
                QrSuggestionDialog(
                    suggestion = suggestion,
                    currentUrl = "",
                    development = false,
                    previousPin = { _, _ -> null },
                    mustTypeIn = { _, _ -> false },
                    newTrust = { _, _, _ -> newTrust },
                    onCancel = {},
                    onAdopt = {},
                    addresses = NetworkAddressRules
                )
            }
        }
        compose.waitForIdle()
    }

    @Test
    fun `a code that pins the server says so, also with only the server key`() {
        show(QrLoginPayload("https://brick.example.org", "bim:abc", leaf = KEY), newTrust = true)
        compose.onNodeWithText(ctx.getString(R.string.setup_qr_leaf_trust)).performScrollTo()
    }

    @Test
    fun `a system root from the code says it trusts the server permanently`() {
        show(QrLoginPayload("https://brick.example.org", "bim:abc", fingerprint = KEY), newTrust = true)
        compose.onNodeWithText(ctx.getString(R.string.setup_qr_pin)).performScrollTo()
    }

    @Test
    fun `an address already pinned gets no trust sentence`() {
        show(QrLoginPayload("https://brick.example.org", "bim:abc", fingerprint = KEY, leaf = KEY), newTrust = false)
        compose.onAllNodesWithText(ctx.getString(R.string.setup_qr_pin)).assertCountEquals(0)
        compose.onAllNodesWithText(ctx.getString(R.string.setup_qr_leaf_trust)).assertCountEquals(0)
    }

    private companion object {
        val KEY: String = Base64.getEncoder().encodeToString(ByteArray(32) { 7 })
    }
}
