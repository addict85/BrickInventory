package ch.brickinventoryapp.app

import android.content.Context
import android.content.res.Configuration
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.account.ui.AccountTarget
import ch.brickinventoryapp.app.testing.HiltTestActivity
import ch.brickinventoryapp.app.testing.RegisterHiltTestActivity
import ch.brickinventoryapp.app.testing.TestApp
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.testing.createAndroidComposeRule
import ch.brickinventoryapp.ui.testing.driveUntil
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.RuleChain
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.util.Locale

/**
 * “More” leads with the most used entry, the price alerts (as on the web page); the sections
 * live there and nowhere else — the settings do not lead to them a second time.
 *
 * Counter-checks (run here):
 *   the vouchers entry moved before the price alerts in MoreScreen → red “the first entry … opens the price alerts”
 *     and “More shows the groups …”;
 *   a „Lagerorte verwalten“ entry (storage_manage) added to SettingsScreen → red “the settings lead …”;
 *   the „Konto“ entry back on More → red “the account page opens from the settings …”;
 *   onAccount in AccountGraph without navigating → red the same check (account page not shown);
 *   Lagerorte and Haushalt swapped in MORE_SECTIONS → red “More shows the groups of
 *   shared/more-menu.json”; nav_group_manage (de) back to „Bestand verwalten“ → red the same check;
 *   removeShares starting as false in MoreScreen → red “sign-out takes the received shares along …” (false sent);
 *   onLogout(removeShares) without hasShares → red the same test (the choice offered with no shares).
 *   A  the sign-out question ignoring what is not sent → red “sign-out sends what waits first …” (no number named)
 */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "w411dp-h891dp-port-xxhdpi")
class MorePageTest {

    private val compose = createAndroidComposeRule<HiltTestActivity>()

    @get:Rule
    val rules: RuleChain = RuleChain.outerRule(RegisterHiltTestActivity()).around(compose)

    private val ctx: Context = ApplicationProvider.getApplicationContext()
    private val app = TestApp()

    @After fun tearDown() = app.close()

    @Test
    fun `the first entry of the More page opens the price alerts`() {
        val opened = mutableListOf<Any>()
        compose.setContent { MoreScreen(onTarget = { opened += it }, isAdmin = true, onLogout = {}) }
        compose.waitForIdle()
        compose.onAllNodes(hasClickAction()).onFirst().performClick()
        assertEquals(listOf<Any>(AccountTarget.PriceAlarms), opened)
    }

    @Test
    fun `sign-out takes the received shares along unless the guest keeps them`() {
        val chosen = mutableListOf<Boolean>()
        var shares by mutableStateOf(true)
        compose.setContent { MoreScreen(onTarget = {}, isAdmin = false, onLogout = { chosen += it }, hasShares = shares) }
        fun signOut(keep: Boolean) {
            compose.onNodeWithTag("more-logout").performScrollTo().performClick()
            if (keep) compose.onNodeWithTag("logout-remove-shares").performClick()
            compose.onNode(hasText(ctx.getString(R.string.main_menu_logout)) and hasAnyAncestor(isDialog())).performClick()
            compose.waitForIdle()
        }
        signOut(keep = false)
        signOut(keep = true)
        // Without received shares the dialog asks nothing about them.
        shares = false
        compose.onNodeWithTag("more-logout").performScrollTo().performClick()
        compose.onNodeWithTag("logout-remove-shares").assertDoesNotExist()
        compose.onNode(hasText(ctx.getString(R.string.main_menu_logout)) and hasAnyAncestor(isDialog())).performClick()
        assertEquals(listOf(true, false, false), chosen)
    }

    @Test
    fun `sign-out sends what waits first and names what would be lost`() {
        var unsent by mutableStateOf(3)
        var sent = 0
        var signedOut = 0
        compose.setContent {
            MoreScreen(onTarget = {}, isAdmin = false, onLogout = { signedOut++ }, unsent = UnsentState(unsent) { sent++ })
        }
        compose.onNodeWithTag("more-logout").performScrollTo().performClick()
        compose.waitForIdle()
        assertEquals("sending is tried before the question", 1, sent)
        compose.onNodeWithText(ctx.resources.getQuantityString(R.plurals.logout_unsent_text, 3, 3)).fetchSemanticsNode()

        // One could not be sent: the loss needs its own yes.
        unsent = 1
        compose.onNodeWithText(ctx.resources.getQuantityString(R.plurals.logout_unsent_text, 1, 1)).fetchSemanticsNode()
        compose.onNodeWithText(ctx.getString(R.string.logout_unsent_confirm)).fetchSemanticsNode()

        unsent = 0
        compose.waitForIdle()
        compose.onNodeWithText(ctx.getString(R.string.logout_confirm_text)).fetchSemanticsNode()
        compose.onNode(hasText(ctx.getString(R.string.main_menu_logout)) and hasAnyAncestor(isDialog())).performClick()
        assertEquals(1, signedOut)
    }

    @Test
    fun `the settings lead to none of the sections on More`() {
        app.show(compose)
        driveUntil("gallery", { app.world.paths.requests.size }) { true }
        for (label in listOf(R.string.nav_more, R.string.nav_settings)) {
            compose.onAllNodes(hasText(ctx.getString(label)) and hasClickAction()).onFirst().performClick()
            compose.waitForIdle()
        }
        val sections = listOf(
            R.string.vouchers_title,
            R.string.alerts_group,
            R.string.storage_manage,
            R.string.household_title,
            R.string.csv_upload_title
        ).map(ctx::getString)
        assertTrue(
            "not on the settings",
            compose.onAllNodesWithText(ctx.getString(R.string.settings_currency)).fetchSemanticsNodes().isNotEmpty()
        )
        val twice = sections.filter { compose.onAllNodes(hasText(it) and hasClickAction()).fetchSemanticsNodes().isNotEmpty() }
        assertEquals("sections reachable a second time from the settings", emptyList<String>(), twice)
    }

    @Test
    fun `the account page opens from the settings, and More has no second entry for it`() {
        app.show(compose)
        driveUntil("gallery", { app.world.paths.requests.size }) { true }
        compose.onAllNodes(hasText(ctx.getString(R.string.nav_more)) and hasClickAction()).onFirst().performClick()
        compose.waitForIdle()
        val account = ctx.getString(R.string.account_title)
        assertTrue(
            "More still lists the account page",
            compose.onAllNodes(hasText(account) and hasClickAction()).fetchSemanticsNodes().isEmpty()
        )
        compose.onAllNodes(hasText(ctx.getString(R.string.nav_settings)) and hasClickAction()).onFirst().performClick()
        compose.waitForIdle()
        compose.onNode(hasText(ctx.getString(R.string.settings_account_open)) and hasClickAction())
            .performScrollTo().performClick()
        compose.waitForIdle()
        assertTrue(
            "the account page is not shown",
            compose.onAllNodesWithText(ctx.getString(R.string.account_profile_title), ignoreCase = true)
                .fetchSemanticsNodes().isNotEmpty()
        )
    }

    @Test
    fun `More shows the groups of shared-more-menu json, in order and with its names`() {
        val spec = JSONObject(checkNotNull(javaClass.getResourceAsStream("/more-menu.json")).bufferedReader().readText())
            .getJSONArray("groups")
        val groups = (0 until spec.length()).map { spec.getJSONObject(it) }
        val forApp = { item: JSONObject ->
            item.optJSONArray("platforms")?.let { p ->
                (0 until p.length()).any {
                    p.getString(it) == "android"
                }
            } ?: true
        }
        val expected = groups.flatMap { g ->
            g.getJSONArray(
                "items"
            ).let { a -> (0 until a.length()).map(a::getJSONObject) }.filter(forApp)
        }
        compose.setContent { MoreScreen(onTarget = {}, isAdmin = true, onLogout = {}) }
        compose.waitForIdle()
        // What is drawn, in the order a screen reader walks it.
        val tagged = SemanticsMatcher("an entry of More") {
            it.config.getOrNull(SemanticsProperties.TestTag)?.let { t -> t.startsWith("more-") && t != "more-logout" } == true
        }
        val shown = compose.onAllNodes(tagged, useUnmergedTree = true).fetchSemanticsNodes()
            .map { it.config[SemanticsProperties.TestTag].removePrefix("more-") }
        assertEquals(expected.map { it.getString("id") }, shown)
        // The names in both languages, groups and entries.
        for ((language, key) in listOf(Locale.ENGLISH to "en", Locale.GERMAN to "de")) {
            val res = ctx.createConfigurationContext(Configuration(ctx.resources.configuration).apply { setLocale(language) })
            assertEquals(key, groups.map { it.getString(key) }, MORE_SECTIONS.map { res.getString(it.title) })
            assertEquals(key, expected.map { it.getString(key) }, MORE_SECTIONS.flatMap { it.entries }.map { res.getString(it.title) })
        }
    }
}
