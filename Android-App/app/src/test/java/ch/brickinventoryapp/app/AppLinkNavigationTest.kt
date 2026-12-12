package ch.brickinventoryapp.app

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.core.net.toUri
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.NavHostController
import androidx.navigation.compose.rememberNavController
import androidx.navigation.toRoute
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.app.link.LinkEntryPoint
import ch.brickinventoryapp.app.link.forwardLink
import ch.brickinventoryapp.app.testing.HiltTestActivity
import ch.brickinventoryapp.app.testing.RegisterHiltTestActivity
import ch.brickinventoryapp.app.testing.TestApp
import ch.brickinventoryapp.collection.ui.CollectionTarget
import ch.brickinventoryapp.dataapi.share.ReceivedShare
import ch.brickinventoryapp.dataapi.share.ShareRepository
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.share.ui.ShareTarget
import ch.brickinventoryapp.share.ui.viewmodel.RedeemViewModel
import ch.brickinventoryapp.state.ui.LinkInbox
import ch.brickinventoryapp.ui.testing.driveUntil
import ch.brickinventoryapp.uistate.ScannerOrigin
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.RuleChain
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import kotlin.reflect.KClass

/**
 * From the intent a browser or launcher sends to the destination the app shows: LinkEntryPoint's forwarding,
 * the LinkInbox, AppViewModel and the one dispatch (link/OpenLink.kt) on the real graph. Run on [TestApp].
 *
 * Counter-checks (each alone, seen red):
 *   OpenLink: Scan → `navigate(CollectionTarget.Wanted)` → red “brickinventory://scan opens the scanner”
 *   OpenLink: `popUpTo<CollectionTarget.Gallery>()` removed → red “… back leads to the gallery”
 *   openAddSet() without storeTypeIn → red “brickinventory://add opens the add form”
 *   AppNavigation: `startDest == CollectionTarget.Gallery` check removed → red “signed out, the target waits …”
 *     (no graph yet: navigate throws)
 *   manifest: host `wanted` removed from the LinkEntryPoint filter → red “the manifest hands … to LinkEntryPoint”
 *   OpenLink: Share → `onGallery(CollectionTarget.Wanted)` → red “a share link opens its code step …”
 *   OpenLink: Share → `navigate(ShareTarget.Redeem(link.token))` (token as the route's id) → red “a share link
 *     opens its code step …” (token in the route)
 *   AppNavigation: `loginKnown &&` removed → red “a share link before the store is read …” (navigate without a graph throws)
 */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "w411dp-h891dp-port-xxhdpi")
class AppLinkNavigationTest {

    private val compose = createAndroidComposeRule<HiltTestActivity>()

    @get:Rule
    val rules: RuleChain = RuleChain.outerRule(RegisterHiltTestActivity()).around(compose)

    private val ctx: Context = ApplicationProvider.getApplicationContext()
    private val apps = mutableListOf<TestApp>()
    private lateinit var nav: NavHostController

    @After fun tearDown() = apps.forEach { it.close() }

    private fun start(signedIn: Boolean = true): TestApp {
        val app = TestApp(signedIn = signedIn).also { apps += it }
        app.viewModels.put { RedeemViewModel(NoShares, app.shareLinks, it) }
        compose.activity.viewModels = app.viewModels
        compose.setContent {
            nav = rememberNavController()
            app.Themed { BrickInventoryRoute(app.activity, app.images, nav) }
        }
        idle(app)
        return app
    }

    private fun idle(app: TestApp) {
        driveUntil("idle", { app.world.paths.requests.size }) { true }
        compose.waitForIdle()
    }

    private fun view(link: String) = Intent(Intent.ACTION_VIEW, link.toUri())

    /** What LinkEntryPoint and MainActivity do with an arriving link. */
    private fun arrive(app: TestApp, intent: Intent) {
        val inbox = LinkInbox()
        val next = forwardLink(ctx, intent, inbox)
        assertEquals(MainActivity::class.java.name, next.component?.className)
        assertNull("MainActivity gets no data", next.data)
        compose.runOnUiThread { app.activity.app.requestLink(inbox.pickUp()) }
        idle(app)
    }

    private fun at(route: KClass<*>) = nav.currentDestination?.hasRoute(route) == true
    private fun shows(text: Int) = compose.onAllNodesWithText(ctx.getString(text)).fetchSemanticsNodes().isNotEmpty()

    @Test
    fun `brickinventory set opens the set detail, back leads to the gallery`() {
        val app = start()
        nav.let { compose.runOnUiThread { it.navigate(CollectionTarget.Comparison) } }
        idle(app)
        arrive(app, view("brickinventory://set/75192-1"))
        assertTrue(at(CollectionTarget.SetDetail::class))
        assertEquals("75192-1", nav.currentBackStackEntry!!.toRoute<CollectionTarget.SetDetail>().setNumber)
        assertTrue("the set page is drawn", shows(R.string.detail_section_details))
        assertTrue(
            "back leads to the gallery",
            nav.previousBackStackEntry?.destination?.hasRoute(CollectionTarget.Gallery::class) == true,
        )
    }

    @Test
    fun `brickinventory scan opens the scanner`() {
        val app = start()
        arrive(app, view("brickinventory://scan"))
        assertTrue(at(CollectionTarget.BarcodeScanner::class))
        assertEquals(
            "the gallery's own scan: owned sets open",
            ScannerOrigin.GALLERY_SEARCH,
            nav.currentBackStackEntry!!.toRoute<CollectionTarget.BarcodeScanner>().origin,
        )
    }

    @Test
    fun `brickinventory add opens the add form`() {
        val app = start()
        assertFalse(shows(R.string.gallery_add_set_title))
        arrive(app, view("brickinventory://add"))
        assertTrue(at(CollectionTarget.Gallery::class))
        assertTrue("the add form is open", shows(R.string.gallery_add_set_title))
    }

    @Test
    fun `brickinventory wanted opens the wishlist`() {
        val app = start()
        arrive(app, view("brickinventory://wanted"))
        assertTrue(at(CollectionTarget.Wanted::class))
    }

    @Test
    fun `an unknown link starts the app without a target`() {
        val app = start()
        for (link in listOf("brickinventory://settings", "brickinventory://set/1/../konto", "https://nas.example/#/set/1")) {
            arrive(app, view(link))
            assertTrue(link, at(CollectionTarget.Gallery::class))
        }
        arrive(app, Intent(Intent.ACTION_SEND, "brickinventory://wanted".toUri()))
        assertTrue("only VIEW is a link", at(CollectionTarget.Gallery::class))
    }

    @Test
    fun `signed out, the target waits for the sign-in`() {
        val app = start(signedIn = false)
        arrive(app, view("brickinventory://set/75192-1"))
        compose.runOnUiThread { app.signIn() }
        idle(app)
        assertTrue("after the sign-in the set opens", at(CollectionTarget.SetDetail::class))
    }

    @Test
    fun `a share link opens its code step without sending anything`() {
        val app = start()
        arrive(app, view("brickinventory://share/nas.example:8443?t=$SHARE_TOKEN"))
        assertTrue(at(ShareTarget.Redeem::class))
        val route = nav.currentBackStackEntry!!.toRoute<ShareTarget.Redeem>()
        assertFalse("the token stays out of the back stack", route.toString().contains(SHARE_TOKEN))
        assertTrue("the code step is drawn", shows(R.string.share_send_code))
        assertEquals("the step took the link", null, app.shareLinks.take(route.linkId))
    }

    @Test
    fun `a share link before the store is read waits for the graph`() {
        val app = start(signedIn = false)
        arrive(app, view("brickinventory://share/nas.example?t=$SHARE_TOKEN"))
        compose.runOnUiThread { app.signIn() }
        idle(app)
        assertTrue("once the graph exists the code step opens", at(ShareTarget.Redeem::class))
    }

    @Test
    fun `the manifest hands every link form and shortcut to LinkEntryPoint`() {
        val pm = ctx.packageManager
        val entry = ComponentName(ctx, LinkEntryPoint::class.java)
        assertTrue("browsers and launchers need it exported", pm.getActivityInfo(entry, 0).exported)
        val links = listOf(
            "brickinventory://set/75192-1",
            "brickinventory://scan",
            "brickinventory://add",
            "brickinventory://wanted",
            "brickinventory://share/nas.example?t=$SHARE_TOKEN",
        )
        for (link in links) {
            val found = pm.queryIntentActivities(
                view(link).addCategory(Intent.CATEGORY_BROWSABLE).setPackage(ctx.packageName),
                PackageManager.MATCH_DEFAULT_ONLY,
            )
            assertEquals(link, listOf(LinkEntryPoint::class.java.name), found.map { it.activityInfo.name })
        }
    }

    private companion object {
        val SHARE_TOKEN = "S".repeat(43)

        /** A guest share server that is never asked: opening the link must not mail anyone. */
        object NoShares : ShareRepository {
            override val shares: StateFlow<List<ReceivedShare>> = MutableStateFlow(emptyList())
            override suspend fun find(host: String, token: String): String? = null
            override suspend fun requestCode(host: String, fingerprint: String?, token: String) = error("no code without a tap")
            override suspend fun confirm(host: String, fingerprint: String?, token: String, code: String) = error("not asked")
            override suspend fun info(id: String) = error("not asked")
            override suspend fun remove(id: String) = error("not asked")
        }
    }
}
