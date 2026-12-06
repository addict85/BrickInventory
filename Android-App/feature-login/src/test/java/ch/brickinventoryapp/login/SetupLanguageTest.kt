package ch.brickinventoryapp.login

import androidx.activity.ComponentActivity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import ch.brickinventoryapp.login.ui.screens.SetupScreen
import ch.brickinventoryapp.network.util.NetworkAddressRules
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.LocalAddressRules
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * Setup offers the app language before any sign-in: a French or Italian phone otherwise
 * starts in English with the settings out of reach. The choice goes to the same action
 * as in the settings (AppearanceActions.setLanguage, applied by AppCompatLanguage).
 *
 * Counter-check (seen red 06.12.2026): the LanguageButton call removed from SetupScreen →
 * red “setup offers the language …” (no button); `if (code != chosen)` dropped →
 * red “choosing the current language changes nothing” (call with "de").
 */
@RunWith(RobolectricTestRunner::class)
class SetupLanguageTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val ctx get() = compose.activity
    private val chosen = mutableListOf<String>()

    private fun showSetup() = compose.setContent {
        CompositionLocalProvider(LocalAddressRules provides NetworkAddressRules) {
            BrickInventoryManagerTheme {
                SetupScreen(currentUrl = "", onSave = {}, language = "de", onLanguage = { chosen += it })
            }
        }
    }

    private fun openMenu() =
        compose.onNode(hasText(ctx.getString(R.string.setup_language)) and hasClickAction()).performClick()

    @Test
    fun `setup offers the language and hands the choice to the app language`() {
        showSetup()
        openMenu()
        compose.onNodeWithText(ctx.getString(R.string.settings_language_de)).assertIsSelected()
        compose.onNodeWithText(ctx.getString(R.string.settings_language_en)).performClick()
        compose.waitForIdle()
        assertEquals(listOf("en"), chosen)
    }

    @Test
    fun `choosing the current language changes nothing`() {
        showSetup()
        openMenu()
        compose.onNodeWithText(ctx.getString(R.string.settings_language_de)).performClick()
        compose.waitForIdle()
        assertEquals(emptyList<String>(), chosen)
    }
}
