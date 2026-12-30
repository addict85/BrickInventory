package ch.brickinventoryapp.account

import android.content.Context
import android.content.Intent
import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.account.ui.DesignChoice
import ch.brickinventoryapp.account.ui.screens.SOURCE_LINK
import ch.brickinventoryapp.account.ui.screens.SettingsExits
import ch.brickinventoryapp.account.ui.screens.SettingsScreen
import ch.brickinventoryapp.account.ui.screens.SettingsState
import ch.brickinventoryapp.account.ui.viewmodel.SettingsActions
import ch.brickinventoryapp.model.appearance.Design
import ch.brickinventoryapp.model.util.AppVersion
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.session.AppUiState
import ch.brickinventoryapp.state.ui.viewmodel.AppearanceActions
import ch.brickinventoryapp.ui.components.LocalAppVersion
import ch.brickinventoryapp.ui.testing.createComposeRule
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.lang.reflect.Proxy

/**
 * Settings split what stays on this phone from what follows the account: language and
 * appearance under „Dieses Gerät“, currency and price choices under „Konto“.
 *
 * Counter-check (patch settings-one-card): price settings back in the
 * device card, no account card → red “device and account settings …”
 * Counter-checks for the merged settings (30.11.2026, run locally):
 *   the design choice in the device card → red “the design and the way to the account …”
 *   the row to the account without its onClick → red the same check (openAccount not called)
 *   the logout button back at the end → red “signing out is not offered here …”
 *   D  the privacy text of the store build for every build → red “a build without a store does not name …”
 * Counter-checks for the source link (08.12.2026, run locally):
 *   the button's onClick emptied → red “the source link opens the published code …” (no intent)
 *   openExtern() with http instead of the resource → red the same check (no intent)
 * Counter-checks (measured 22.12.2026, each alone):
 *   A  the Text with about_trademark removed from PrivacyCard → red “the privacy card names the data
 *      sources and the LEGO trademark …”
 *   E  the Text with about_bricklink removed → red “… shows BrickLink's notice word for word”
 *
 *   C  the condition on storeUpdates removed, or the Text with it → red “only a build without a store …”
 *
 * Counter-checks (not measured):
 *   B  the Text with about_data_sources removed → red the same check
 */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "de-rCH-w411dp-h2400dp-port-xxhdpi")
class SettingsGroupsTest {

    @get:Rule
    val compose = createComposeRule()

    private val ctx: Context = ApplicationProvider.getApplicationContext()

    private inline fun <reified T> none(): T =
        Proxy.newProxyInstance(T::class.java.classLoader, arrayOf(T::class.java)) { self, method, args ->
            // Compose compares the parameters when the content is drawn again.
            if (method.name == "equals") self === args[0] else null
        } as T

    /** Top edge of the first node showing [id]; card titles may be set in capitals. */
    private fun top(id: Int): Float {
        val text = ctx.getString(id)
        val nodes = compose.onAllNodes(hasText(text, ignoreCase = true), useUnmergedTree = true).fetchSemanticsNodes()
        assertTrue("“$text” not shown", nodes.isNotEmpty())
        return nodes.first().boundsInRoot.top
    }

    private val opened = mutableListOf<String>()

    private val exits = object : SettingsExits {
        override fun switchServer() { opened += "server" }
        override fun setUserCa(on: Boolean) = Unit
        override fun openAccount() { opened += "account" }
        override fun chooseDesign(own: Design?) { opened += "design:$own" }
    }

    private fun show(version: () -> AppVersion = { AppVersion("1.2.3", 1) }) {
        compose.setContent {
            CompositionLocalProvider(LocalAppVersion provides version()) {
                BrickInventoryManagerTheme(theme = Design.CLASSIC) {
                    SettingsScreen(
                        uiState = SettingsState(
                            AppUiState(serverUrl = "https://brick.example.org"),
                            "system",
                            Design.CLASSIC,
                            false,
                            false,
                            false,
                            false,
                            accountDesign = DesignChoice(Design.CLASSIC, Design.CLASSIC, null)
                        ),
                        actions = none<SettingsActions>(),
                        appearance = none<AppearanceActions>(),
                        exits = exits,
                        scrollState = rememberScrollState(),
                    )
                }
            }
        }
        compose.waitForIdle()
    }

    @Test
    fun `the design and the way to the account stand in the account card`() {
        show()
        val account = top(R.string.settings_group_account)
        assertTrue("design in the account card", account < top(R.string.settings_color_scheme))
        assertTrue("account link in the account card", account < top(R.string.settings_account_open))
        compose.onNode(hasText(ctx.getString(R.string.settings_account_open)) and hasClickAction()).performClick()
        assertEquals(listOf("account"), opened)
    }

    @Test
    fun `the source link opens the published code in the browser`() {
        show()
        compose.onNodeWithTag(SOURCE_LINK).performScrollTo().performClick()
        val started = shadowOf(ApplicationProvider.getApplicationContext<android.app.Application>()).nextStartedActivity
        assertEquals(Intent.ACTION_VIEW, started?.action)
        assertEquals(ctx.getString(R.string.source_url), started?.data?.toString())
        assertTrue("only browsable apps answer", started?.hasCategory(Intent.CATEGORY_BROWSABLE) == true)
    }

    @Test
    fun `the privacy card names the data sources and the LEGO trademark below the source link`() {
        show()
        compose.onNode(hasText(ctx.getString(R.string.about_trademark))).performScrollTo()
        val link = top(R.string.source_code)
        val sources = top(R.string.about_data_sources)
        assertTrue("data sources below the source link", link < sources)
        assertTrue("trademark below the data sources", sources < top(R.string.about_trademark))
        compose.onNode(hasText(ctx.getString(R.string.contact_mail), substring = true)).assertExists()
    }

    @Test
    fun `the privacy card shows BrickLink's notice word for word`() {
        show()
        // Spelled out: the API terms prescribe the wording, so an edited resource must not pass.
        compose.onNode(
            hasText(
                "The term 'BrickLink' is a trademark of the LEGO Group BrickLink. This application uses the " +
                    "BrickLink API but is not endorsed or certified by LEGO BrickLink, Inc.",
            ),
        ).assertExists()
    }

    @Test
    fun `only a build without a store tells its user to look for updates`() {
        var version by mutableStateOf(AppVersion("1.2.3", 1, storeUpdates = false))
        show { version }
        compose.onNode(hasText(ctx.getString(R.string.about_updates_yourself, "1.2.3"))).assertExists()
        version = AppVersion("1.2.3", 1)
        compose.onNode(hasText(ctx.getString(R.string.about_updates_yourself, "1.2.3"))).assertDoesNotExist()
    }

    @Test
    fun `a build without a store does not name Google services it does not have`() {
        var version by mutableStateOf(AppVersion("1.2.3", 1, storeUpdates = false))
        show { version }
        compose.onNode(hasText(ctx.getString(R.string.privacy_text_no_store))).assertExists()
        compose.onNode(hasText(ctx.getString(R.string.privacy_text))).assertDoesNotExist()
        version = AppVersion("1.2.3", 1)
        compose.onNode(hasText(ctx.getString(R.string.privacy_text))).assertExists()
    }

    @Test
    fun `signing out is not offered here, it stands once on More`() {
        show()
        assertTrue(compose.onAllNodes(hasText(ctx.getString(R.string.settings_logout))).fetchSemanticsNodes().isEmpty())
    }

    @Test
    fun `device and account settings stand in two cards`() {
        show()
        val device = top(R.string.settings_group_device)
        val account = top(R.string.settings_group_account)
        assertTrue("language in the device card", device < top(R.string.settings_language))
        assertTrue("appearance before the account card", top(R.string.settings_dark_label) < account)
        assertTrue("currency in the account card", account < top(R.string.settings_currency))
        assertTrue("price choice in the account card", account < top(R.string.settings_price_condition))
        assertTrue("preselection in the account card", account < top(R.string.settings_default_condition))
    }
}
