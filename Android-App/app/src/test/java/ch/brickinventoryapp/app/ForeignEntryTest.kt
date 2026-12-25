package ch.brickinventoryapp.app

import android.content.ComponentName
import android.content.ContextWrapper
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.core.content.IntentCompat
import androidx.core.net.toUri
import androidx.navigation.NavController
import androidx.navigation.NavHostController
import androidx.navigation.compose.ComposeNavigator
import androidx.navigation.compose.composable
import androidx.navigation.createGraph
import ch.brickinventoryapp.app.link.LinkEntryPoint
import ch.brickinventoryapp.app.ui.components.UserCaDialog
import ch.brickinventoryapp.dataapi.alarm.PRICE_ALERT_SET_EXTRA
import ch.brickinventoryapp.datasync.services.service.PartListsProvider
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.ui.AppLink
import ch.brickinventoryapp.state.ui.LinkInbox
import ch.brickinventoryapp.ui.components.OverlayGuard
import ch.brickinventoryapp.ui.testing.createAndroidComposeRule
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.shadows.ShadowDialog

/**
 * What a foreign app can reach: the notification entry not at all, the
 * exported MainActivity only without a target. Plus the confirmation for user CAs with
 * protection against overlaid windows (tapjacking).
 *
 * Counter-checks (Robolectric, each measured red once):
 *   (a) MessageEntryPoint exported="true" → red “the entry point of the notifications is
 *       not exported”
 *   (b) OverlayGuard() removed from UserCaDialog → red “the confirmation
 *       …” (patch user-ca-without-overlay-protection)
 *   (c) forwardMessage() attaches the extra to the app's start → red “the
 *       own notification opens its set …”
 *   (d) OverlayGuard() does not reset when leaving → red “a
 *       protected screen protects the activity only while it is shown”
 *       (patch overlay-stays-on)
 *   (e) OnlyLauncherStart.onCreate removes nothing any more → red “a foreign
 *       start …”
 *   (f) removeForeignDetails() leaves the extras → red “without extras
 *       a foreign deep link …” and “a foreign start …”
 *   (g) PartListsProvider.selection() returns the view without createChooser → red
 *       “the parts list goes out only via the system's chooser” (patch part-list-without-selection)
 *   (h) LinkEntryPoint.onCreate without finish() → red “the entry activities hand the target on …”
 *       („the link entry closes“)
 *   (i) PartListsProvider.revokeGrants() with an empty body → red “the read grant on the parts list can be ended”
 */
@RunWith(RobolectricTestRunner::class)
class ForeignEntryTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val ctx get() = compose.activity

    @Test
    fun `the entry point of the notifications is not exported`() {
        val pm = ctx.packageManager
        assertFalse(pm.getActivityInfo(ComponentName(ctx, MessageEntryPoint::class.java), 0).exported)
        assertTrue("the launcher needs MainActivity", pm.getActivityInfo(ComponentName(ctx, MainActivity::class.java), 0).exported)
    }

    @Test
    fun `the own notification opens its set, the app gets no extras`() {
        val inbox = LinkInbox()
        val next = forwardMessage(ctx, Intent().putExtra(PRICE_ALERT_SET_EXTRA, "75192-1"), inbox)
        assertEquals(MainActivity::class.java.name, next.component?.className)
        assertNull("MainActivity reads no extras; there are none either", next.extras)
        assertEquals(AppLink.SetDetail("75192-1"), inbox.pickUp())
    }

    /** The two entry activities as the system starts them: they store the target, start the app and close. */
    @Test
    fun `the entry activities hand the target on, start the app without data and close`() {
        val link = Robolectric.buildActivity(
            LinkEntryPoint::class.java,
            Intent(Intent.ACTION_VIEW, "brickinventory://wanted".toUri()),
        ).create().get()
        val linkNext = shadowOf(link).nextStartedActivity
        assertEquals(MainActivity::class.java.name, linkNext.component?.className)
        assertNull("MainActivity gets no data", linkNext.data)
        assertTrue("the link entry closes", link.isFinishing)
        assertEquals(AppLink.Wanted, link.inbox.pickUp())

        val message = Robolectric.buildActivity(
            MessageEntryPoint::class.java,
            Intent().putExtra(PRICE_ALERT_SET_EXTRA, "75192-1"),
        ).create().get()
        val messageNext = shadowOf(message).nextStartedActivity
        assertEquals(MainActivity::class.java.name, messageNext.component?.className)
        assertNull("MainActivity gets no extras", messageNext.extras)
        assertTrue("the notification entry closes", message.isFinishing)
        assertEquals(AppLink.SetDetail("75192-1"), message.inbox.pickUp())
    }

    @Test
    fun `an invalid or missing target opens nothing, the app starts anyway`() {
        val inbox = LinkInbox()
        for (arrival in listOf(null, Intent(), Intent().putExtra(PRICE_ALERT_SET_EXTRA, "1/../konto"))) {
            val next = forwardMessage(ctx, arrival, inbox)
            assertEquals(MainActivity::class.java.name, next.component?.className)
            assertNull(inbox.pickUp())
        }
    }

    @Test
    fun `the confirmation is protected against overlays and passes the yes on`() {
        var yes = 0
        var no = 0
        compose.setContent { BrickInventoryManagerTheme { UserCaDialog(onYes = { yes++ }, onCancel = { no++ }) } }
        compose.waitForIdle()
        val dialog = ShadowDialog.getLatestDialog()
        assertTrue("touches through a foreign window would get through", dialog.window!!.decorView.filterTouchesWhenObscured)
        compose.onNodeWithText(ctx.getString(R.string.user_ca_question_yes)).performClick()
        assertEquals(1, yes)
        assertEquals(0, no)
    }

    @Test
    fun `a protected screen protects the activity only while it is shown`() {
        val show = androidx.compose.runtime.mutableStateOf(true)
        compose.setContent { if (show.value) OverlayGuard() }
        compose.waitForIdle()
        val window = compose.activity.window.decorView
        assertTrue("touches through a foreign window would get through", window.filterTouchesWhenObscured)
        show.value = false
        compose.waitForIdle()
        assertFalse("after the screen the rest of the app stays without", window.filterTouchesWhenObscured)
    }

    // How navigation expects the path to the target in the start intent: root graph, then the target.
    private fun attack(nav: NavController) = Intent(Intent.ACTION_MAIN).apply {
        putExtra(NavController.KEY_DEEP_LINK_IDS, intArrayOf(nav.graph.id, nav.graph.findNode("konto")!!.id))
        data = "android-app://androidx.navigation/konto".toUri()
    }

    private fun navigation() = NavHostController(ctx.applicationContext).apply {
        navigatorProvider.addNavigator(ComposeNavigator())
        graph = createGraph(startDestination = "start") {
            composable("start") {}
            composable("konto") {}
        }
    }

    @Test
    fun `without extras a foreign deep link does not navigate`() {
        val open = navigation()
        assertTrue("without removing, the foreign start jumps into the destination", open.handleDeepLink(attack(open)))
        assertEquals("konto", open.currentDestination?.route)

        val nav = navigation()
        val cleaned = attack(nav).also { removeForeignDetails(it) }
        assertFalse(nav.handleDeepLink(cleaned))
        assertEquals("start", nav.currentDestination?.route)
    }

    @Test
    fun `a foreign start reaches the activity without extras and data`() {
        val nav = navigation()
        val start = attack(nav).setClass(ctx, ProbeStart::class.java)
        val probe = Robolectric.buildActivity(ProbeStart::class.java, start).create()
        assertNull("extras at start", probe.get().seen?.extras)
        assertNull("data at start", probe.get().seen?.data)

        probe.start().resume().newIntent(attack(nav).setClass(ctx, ProbeStart::class.java))
        assertNull("extras on onNewIntent", probe.get().newValue?.extras)
        assertNull("data on onNewIntent", probe.get().newValue?.data)
        assertTrue("MainActivity does not remove", OnlyLauncherStart::class.java.isAssignableFrom(MainActivity::class.java))
    }

    @Test
    fun `the parts list goes out only via the system's chooser`() {
        val selection = PartListsProvider.selection(ctx, "Teileliste")
        assertEquals("without a chooser the default app would get the inventory", Intent.ACTION_CHOOSER, selection.action)
        val target = IntentCompat.getParcelableExtra(selection, Intent.EXTRA_INTENT, Intent::class.java)!!
        assertEquals(Intent.ACTION_VIEW, target.action)
        assertEquals("content", target.data?.scheme)
        assertTrue("without read permission no app opens the file", (target.flags and Intent.FLAG_GRANT_READ_URI_PERMISSION) != 0)
        val provider = ctx.packageManager.resolveContentProvider(target.data!!.authority!!, 0)
        assertEquals(
            "the Uri points to the manifest's parts list provider",
            PartListsProvider::class.java.name,
            provider?.name
        )
        assertFalse("the parts list provider is exported", provider!!.exported)
    }

    @Test
    fun `the read grant on the parts list can be ended`() {
        val revoked = mutableListOf<Pair<Uri, Int>>()
        val recording = object : ContextWrapper(ctx) {
            override fun revokeUriPermission(uri: Uri, modeFlags: Int) {
                revoked += uri to modeFlags
            }
        }
        val selection = PartListsProvider.selection(ctx, "Teileliste")
        val target = IntentCompat.getParcelableExtra(selection, Intent.EXTRA_INTENT, Intent::class.java)!!

        PartListsProvider.revokeGrants(recording)

        assertEquals(listOf(target.data!! to Intent.FLAG_GRANT_READ_URI_PERMISSION), revoked)
    }
}

/** Records what arrives at the own code after OnlyLauncherStart. */
class ProbeStart : OnlyLauncherStart() {
    var seen: Intent? = null
    var newValue: Intent? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        seen = Intent(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        newValue = Intent(intent)
    }
}
