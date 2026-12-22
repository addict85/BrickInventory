package ch.brickinventoryapp.app

import android.content.Context
import android.os.SystemClock
import android.view.InputDevice
import android.view.MotionEvent
import androidx.activity.ComponentActivity
import androidx.compose.material3.Button
import androidx.compose.material3.Text
import androidx.compose.runtime.State
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.test.onNodeWithText
import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.auth.StepGuard
import ch.brickinventoryapp.dataremote.device.AppearancePrefs
import ch.brickinventoryapp.dataremote.device.DetailVault
import ch.brickinventoryapp.dataremote.device.DeviceMirror
import ch.brickinventoryapp.dataremote.device.DeviceTrust
import ch.brickinventoryapp.dataremote.device.LanguagePrefs
import ch.brickinventoryapp.dataremote.device.WidgetPrefs
import ch.brickinventoryapp.dataremote.redemption.RedemptionPlanner
import ch.brickinventoryapp.dataremote.testing.testTrustCipher
import ch.brickinventoryapp.dataremote.token.TokenParts
import ch.brickinventoryapp.dataremote.token.TokenStore
import ch.brickinventoryapp.model.util.DeviceLock
import ch.brickinventoryapp.model.util.LockWipe
import ch.brickinventoryapp.security.TokenEncryption
import ch.brickinventoryapp.ui.components.OverlayGuard
import ch.brickinventoryapp.ui.components.PrivacyShield
import ch.brickinventoryapp.ui.testing.createAndroidComposeRule
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import ch.brickinventoryapp.uishell.auth.StepLock
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.io.File

/**
 * Protection on the device: a tap while a foreign window covers part of the
 * screen does not count in protected areas; without a choice by the
 * user screenshots and the app overview's thumbnail are allowed.
 *
 * Counter-checks (Robolectric, each measured red once):
 *   (a) OverlayGuard() does not install the filter → red “a partially
 *       obscured window …” (patch partially-obscured-let-through)
 *   (b) hidePreview() with default true → red “a new installation
 *       allows screenshots …” (patch preview-default-on)
 *   (c) Schrittsperre shows the content without confirmation (`if (unlocked || reason.isNotEmpty())`) →
 *       red “the management shows itself only after the device lock”
 *
 *   (d) saveServerUrl() does not call the listeners → red “a different server cancels
 *       running calls …”
 *   (e) saveServerUrl() compares only the origin for the token → red “a different
 *       path on the same host discards the token”
 *   (f) PrivacyShield() without OverlayGuard() → red “sensitive pages are
 *       protected against overlays” (patch screen-protection-without-overlay)
 */
@RunWith(RobolectricTestRunner::class)
class DevicesProtectionTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private var clicks = 0

    private fun show(guarded: State<Boolean>) {
        compose.setContent {
            BrickInventoryManagerTheme {
                if (guarded.value) OverlayGuard()
                Button(onClick = { clicks++ }) { Text("Tippen") }
            }
        }
        compose.waitForIdle()
    }

    private fun event(action: Int, x: Float, y: Float, flags: Int, begin: Long): MotionEvent {
        val p = MotionEvent.PointerProperties().apply {
            id = 0
            toolType = MotionEvent.TOOL_TYPE_FINGER
        }
        val c = MotionEvent.PointerCoords().apply {
            this.x = x
            this.y = y
            pressure = 1f
            size = 1f
        }
        return MotionEvent.obtain(
            begin, SystemClock.uptimeMillis(), action, 1, arrayOf(p), arrayOf(c),
            0, 0, 1f, 1f, 0, 0, InputDevice.SOURCE_TOUCHSCREEN, flags
        )
    }

    /** A tap as the system delivers it: via the window's callbacks. */
    private fun tap(flags: Int) {
        val middle = compose.onNodeWithText("Tippen").fetchSemanticsNode().boundsInWindow.center
        compose.runOnUiThread {
            val begin = SystemClock.uptimeMillis()
            for (action in listOf(MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP)) {
                val e = event(action, middle.x, middle.y, flags, begin)
                compose.activity.window.callback.dispatchTouchEvent(e)
                e.recycle()
            }
        }
        compose.waitForIdle()
    }

    @Test
    fun `a partially obscured window triggers no click in the protected area`() {
        show(mutableStateOf(true))
        tap(MotionEvent.FLAG_WINDOW_IS_PARTIALLY_OBSCURED)
        assertEquals("the tap under a foreign window got through", 0, clicks)
        tap(0)
        assertEquals("an ordinary tap did not get through", 1, clicks)
    }

    @Test
    fun `after the protected area the tap applies again`() {
        val guarded = mutableStateOf(true)
        show(guarded)
        guarded.value = false
        compose.waitForIdle()
        assertSame("the filter stayed on the window", compose.activity, compose.activity.window.callback)
        tap(MotionEvent.FLAG_WINDOW_IS_PARTIALLY_OBSCURED)
        assertEquals(1, clicks)
    }

    /**
     * Guard for every sensitive page: whoever sets Sichtschutz or the Schrittsperre
     * gets the overlay protection along — also before the confirmation. Only
     * the app-wide wish „Vorschau verbergen“ stays without.
     */
    @Test
    fun `sensitive pages are protected against overlays`() {
        val page = mutableStateOf("keine")
        compose.setContent {
            BrickInventoryManagerTheme {
                when (page.value) {
                    "sichtschutz" -> PrivacyShield()
                    "schrittsperre" -> StepLock("Verwaltung", StepGuard { _, _ -> }) { Text("Verwalteraktion") }
                    "vorschau" -> PrivacyShield(coverage = false)
                }
                Text("Seite")
            }
        }
        val window = compose.activity.window.decorView
        for ((name, expected) in listOf("sichtschutz" to true, "keine" to false, "schrittsperre" to true, "vorschau" to false)) {
            compose.runOnUiThread { page.value = name }
            compose.waitForIdle()
            assertEquals("$name: protection against overlays", expected, window.filterTouchesWhenObscured)
        }
    }

    @Test
    fun `the management shows itself only after the device lock`() {
        var confirm: (() -> Unit)? = null
        compose.setContent {
            BrickInventoryManagerTheme {
                StepLock("Verwaltung", StepGuard { _, next -> confirm = next }) { Text("Verwalteraktion") }
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText("Verwalteraktion").assertDoesNotExist()
        val next = confirm
        assertTrue("opening does not ask", next != null)
        compose.runOnUiThread { next?.invoke() }
        compose.waitForIdle()
        compose.onNodeWithText("Verwalteraktion").assertExists()
    }

    /** Token and device store on their own DataStore, as Hilt wires them. */
    private class Device(val trust: DeviceTrust, val appearance: AppearancePrefs)

    private fun stores(): Pair<TokenStore, Device> {
        val ctx = ApplicationProvider.getApplicationContext<Context>()
        val store = PreferenceDataStoreFactory.create { File(ctx.filesDir, "test-${System.nanoTime()}.preferences_pb") }
        val mirror = DeviceMirror(ctx)
        val cipher = testTrustCipher()
        val details = DetailVault(cipher)
        val trust = DeviceTrust(mirror, cipher)
        val appearance = AppearancePrefs(store, mirror, LanguagePrefs(store, mirror), WidgetPrefs(mirror, details))
        val vault = object : TokenEncryption {
            override fun encrypt(plaintext: String) = plaintext
            override fun decrypt(saved: String) = saved
        }
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        val parts = TokenParts(store, vault, details, trust, scope, LockWipe(), DeviceLock { false })
        return TokenStore(parts, { RedemptionPlanner {} }) to Device(trust, appearance)
    }

    /**
     * The wiring for M1 (pruef6): the server clients listen in here (client/ServerClient.followsTheServer).
     * A different path on the same host is a different server.
     */
    @Test
    fun `a different server cancels running calls, the same one does not`() {
        val (prefs, device) = stores()
        var cancelled = 0
        var userCa = 0
        prefs.onServerSwitch { cancelled++ }
        device.trust.onUserCaSwitch { userCa++ }
        kotlinx.coroutines.runBlocking {
            prefs.saveServerUrl("https://alt.example/brick")
            cancelled = 0
            prefs.saveServerUrl("https://ALT.example:443/brick/")
            assertEquals("the same server cancels nothing", 0, cancelled)
            prefs.saveServerUrl("https://alt.example/andere")
            assertEquals("another path is another application", 1, cancelled)
            prefs.saveServerUrl("https://neu.example")
            assertEquals(2, cancelled)
        }
        device.trust.setUserCa(true)
        assertEquals("the TLS context is rebuilt after switching", 1, userCa)
    }

    /** The token holds only the origin; the previous address contributes the path. */
    @Test
    fun `a different path on the same host discards the token`() {
        val (prefs, _) = stores()
        kotlinx.coroutines.runBlocking {
            prefs.saveServerUrl("https://geteilt.example/brick")
            prefs.saveAuthToken("token-brick")
            prefs.saveServerUrl("https://geteilt.example/brick/")
            assertEquals("the same server keeps the token", "token-brick", prefs.tokenNow())
            prefs.saveServerUrl("https://geteilt.example/andere-app")
            assertEquals("", prefs.tokenNow())
        }
    }

    @Test
    fun `a new installation allows screenshots until the user hides the preview`() {
        val prefs = stores().second.appearance
        assertFalse("without a choice screenshots are blocked", prefs.hidePreview())
        prefs.applyPreviewHidden(true)
        assertTrue(prefs.hidePreview())
    }
}
