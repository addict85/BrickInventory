package ch.brickinventoryapp.login

import androidx.activity.ComponentActivity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.junit4.accessibility.enableAccessibilityChecks
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.unit.Density
import ch.brickinventoryapp.login.ui.QrLoginPayload
import ch.brickinventoryapp.login.ui.screens.QrSuggestionDialog
import ch.brickinventoryapp.network.util.NetworkAddressRules
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.GraphicsMode
import java.util.Base64

/**
 * The short comparison of a scanned code under the Accessibility Test Framework, at normal and at 200 % font:
 * touch targets, contrast and labels of nonce, code and the two answers. Every interaction runs the checks.
 *
 * Counter-check (to be seen red in the next run): the „Stimmt nicht“ button as a bare 32 dp Box with
 * clickable → red “the comparison passes the accessibility checks at 200 percent font” (touch target size).
 */
@RunWith(RobolectricTestRunner::class)
// NATIVE: ATF's contrast check reads a screenshot, which Robolectric's LEGACY mode has none of.
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class QrCompareAccessibilityTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val ctx get() = compose.activity

    @Before
    fun setUp() = compose.enableAccessibilityChecks()

    private fun show(fontScale: Float) {
        compose.setContent {
            val density = LocalDensity.current
            CompositionLocalProvider(LocalDensity provides Density(density.density, fontScale)) {
                BrickInventoryManagerTheme {
                    QrSuggestionDialog(
                        suggestion = QrLoginPayload("https://brick.example.org", "bim:abc", fingerprint = KEY),
                        currentUrl = "",
                        development = false,
                        previousPin = { _, _ -> null },
                        mustTypeIn = { _, _ -> true },
                        newTrust = { _, _, _ -> true },
                        onCancel = {},
                        onAdopt = {},
                        addresses = NetworkAddressRules,
                    )
                }
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText(ctx.getString(R.string.setup_qr_target_confirm, "brick.example.org"))
            .performScrollTo().performClick()
        compose.onNodeWithText(ctx.getString(R.string.setup_qr_compare_yes)).performScrollTo().performClick()
    }

    @Test
    fun `the comparison passes the accessibility checks`() = show(1f)

    @Test
    fun `the comparison passes the accessibility checks at 200 percent font`() = show(2f)

    private companion object {
        val KEY: String = Base64.getEncoder().encodeToString(ByteArray(32) { 9 })
    }
}
