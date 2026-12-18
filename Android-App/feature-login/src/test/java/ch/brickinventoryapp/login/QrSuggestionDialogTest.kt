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
 *   (c) QrCompare's yes passes "" instead of the fingerprint → red "a foreign key counts after the yes …";
 *       `compared != false` dropped from the button → red "a no to the comparison adopts nothing"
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

    private fun showCompare(onAdopt: (String?) -> Unit) {
        compose.setContent {
            BrickInventoryManagerTheme {
                QrSuggestionDialog(
                    suggestion = QrLoginPayload("https://brick.example.org", "bim:abc", fingerprint = KEY),
                    currentUrl = "",
                    development = false,
                    previousPin = { _, _ -> null },
                    mustTypeIn = { _, _ -> true },
                    newTrust = { _, _, _ -> true },
                    onCancel = {},
                    onAdopt = onAdopt,
                    addresses = NetworkAddressRules
                )
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText(ctx.getString(R.string.setup_qr_target_confirm, "brick.example.org"))
            .performScrollTo().performClick()
    }

    @Test
    fun `a foreign key counts after the yes to the short comparison`() {
        var adopted: String? = null
        showCompare { adopted = it }
        val button = compose.onNodeWithText(ctx.getString(R.string.setup_qr_adopt))
        button.assertIsNotEnabled()
        compose.onNodeWithText(ctx.getString(R.string.setup_qr_compare_yes)).performScrollTo().performClick()
        compose.onNodeWithText(ctx.getString(R.string.setup_qr_compare_done)).performScrollTo()
        button.assertIsEnabled().performClick()
        // The whole fingerprint is the transcript QrPinRules accepts (Transcript.of).
        assertEquals(KEY, adopted)
    }

    @Test
    fun `a no to the comparison adopts nothing`() {
        var adopted = 0
        showCompare { adopted++ }
        compose.onNodeWithText(ctx.getString(R.string.setup_qr_compare_no)).performScrollTo().performClick()
        compose.onNodeWithText(ctx.getString(R.string.setup_qr_compare_refused)).performScrollTo()
        compose.onNodeWithText(ctx.getString(R.string.setup_qr_adopt)).assertIsNotEnabled()
        assertEquals(0, adopted)
    }

    @Test
    fun `the 32 characters stay reachable instead of the comparison`() {
        showCompare {}
        compose.onNodeWithText(ctx.getString(R.string.setup_qr_type_instead)).performScrollTo().performClick()
        compose.onAllNodesWithText(ctx.getString(R.string.setup_qr_compare_yes)).assertCountEquals(0)
        compose.onNodeWithText(ctx.getString(R.string.cert_unknown_input)).performScrollTo()
    }

    private companion object {
        val KEY: String = Base64.getEncoder().encodeToString(ByteArray(32) { 7 })
    }
}
