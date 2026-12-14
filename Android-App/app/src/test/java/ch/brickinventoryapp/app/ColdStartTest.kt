package ch.brickinventoryapp.app

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.StateRestorationTester
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.app.testing.HiltTestActivity
import ch.brickinventoryapp.app.testing.RegisterHiltTestActivity
import ch.brickinventoryapp.app.testing.TestApp
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.ui.AppLink
import ch.brickinventoryapp.ui.testing.driveUntil
import org.junit.After
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.RuleChain
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * Before the stored sign-in is read, the app shows no screen at all: neither setup for a signed-in
 * user nor a graph that is rebuilt a moment later. After process death the restored back stack
 * survives that first read, and while the app lock stands the screens leave and come back unchanged.
 * Run on [TestApp].
 *
 * Counter-checks (each alone, seen red):
 *   the `if (!loginKnown) return` before the NavHost removed → red “nothing before the sign-in is read …” and
 *     “after process death …”: setup is composed and asks for its LoginViewModel, which TestApp does not offer
 *   LockGate without its SaveableStateHolder and with the NavController inside the gate
 *     → red “after unlocking the set page stays”
 */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "w411dp-h891dp-port-xxhdpi")
class ColdStartTest {

    private val compose = createAndroidComposeRule<HiltTestActivity>()

    @get:Rule
    val rules: RuleChain = RuleChain.outerRule(RegisterHiltTestActivity()).around(compose)

    private val ctx: Context = ApplicationProvider.getApplicationContext()
    private val apps = mutableListOf<TestApp>()

    @After fun tearDown() = apps.forEach { it.close() }

    private fun app(signedIn: Boolean) = TestApp(signedIn = signedIn).also { apps += it }

    private fun idle(app: TestApp) {
        driveUntil("idle", { app.world.paths.requests.size }) { true }
        compose.waitForIdle()
    }
    private fun shows(text: Int) = compose.onAllNodesWithText(ctx.getString(text)).fetchSemanticsNodes().isNotEmpty()
    private fun onSetup() = shows(R.string.setup_subtitle)
    private fun onSet() = shows(R.string.detail_section_details)

    @Test
    fun `nothing before the sign-in is read, then the collection`() {
        val app = app(signedIn = false)
        app.show(compose)
        idle(app)
        assertFalse("nothing before the sign-in is read", onSetup())
        compose.runOnUiThread { app.signIn() }
        idle(app)
        assertFalse("a signed-in user never sees setup", onSetup())
        assertTrue("the collection after the read", shows(R.string.nav_collection))
    }

    @Test
    fun `after process death the set page stays`() {
        val before = app(signedIn = true)
        var current by mutableStateOf(before)
        val tester = StateRestorationTester(compose)
        compose.activity.viewModels = before.viewModels
        tester.setContent { current.Themed { BrickInventoryRoute(current.activity, current.images) } }
        idle(before)
        compose.runOnUiThread { before.activity.app.requestLink(AppLink.SetDetail("75192-1")) }
        idle(before)
        assertTrue("the set page opened", onSet())
        // A new process: a new session that has not read the store yet.
        val after = app(signedIn = false)
        compose.activity.viewModels = after.viewModels
        current = after
        tester.emulateSavedInstanceStateRestore()
        idle(after)
        compose.runOnUiThread { after.signIn() }
        idle(after)
        assertTrue("after process death the set page stays", onSet())
    }

    @Test
    fun `after unlocking the set page stays`() {
        val app = app(signedIn = true)
        var locked by mutableStateOf(false)
        compose.activity.viewModels = app.viewModels
        compose.setContent {
            app.Themed { LockGate(locked) { nav -> BrickInventoryRoute(app.activity, app.images, nav) } }
        }
        idle(app)
        compose.runOnUiThread { app.activity.app.requestLink(AppLink.SetDetail("75192-1")) }
        idle(app)
        assertTrue("the set page opened", onSet())
        locked = true
        idle(app)
        assertFalse("locked, no screen is composed", onSet())
        locked = false
        idle(app)
        assertTrue("after unlocking the set page stays", onSet())
    }
}
