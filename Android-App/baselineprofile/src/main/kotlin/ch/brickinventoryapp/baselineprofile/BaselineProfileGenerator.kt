package ch.brickinventoryapp.baselineprofile

import android.util.Log
import androidx.benchmark.macro.MacrobenchmarkScope
import androidx.benchmark.macro.junit4.BaselineProfileRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.StaleObjectException
import androidx.test.uiautomator.Until
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.util.regex.Pattern

/**
 * The app's Baseline Profile: cold start, then, signed in, the main tabs. Without a server the app opens setup, so the
 * tabs need one: it comes as instrumentation arguments (`server`, `user`, `password`, `fingerprint`; README), never
 * from the repository. Without them only start-up is recorded. The emulator runs in English, hence the English labels.
 */
@RunWith(AndroidJUnit4::class)
class BaselineProfileGenerator {

    @get:Rule
    val rule = BaselineProfileRule()

    @Test
    fun startupAndMainTabs() = rule.collect(packageName = PACKAGE, includeInStartupProfile = true) {
        pressHome()
        startActivityAndWait()
        val args = InstrumentationRegistry.getArguments()
        val server = args.getString("server") ?: return@collect
        signIn(server, args.getString("user").orEmpty(), args.getString("password").orEmpty(), args.getString("fingerprint"))
        for (tab in listOf("Catalog", "Finance", "More", "Collection")) openTab(tab)
        for (switch in listOf("Parts", "Minifigures", "Sets")) openTab(switch)
    }

    // A profile of the setup screen alone would replace the tab rules, so a failed sign-in is red.
    // From the second iteration on the app starts signed in.
    private fun MacrobenchmarkScope.signIn(server: String, user: String, password: String, fingerprint: String?) {
        device.wait(Until.hasObject(By.text(Pattern.compile("Continue|$TABS"))), WAIT_MS)
        if (device.hasObject(By.text(TABS))) return
        device.findObject(By.clazz(EDIT))?.text = server
        device.findObject(By.text("Continue"))?.click()
        device.wait(Until.hasObject(By.text(SIGN_IN)), WAIT_MS)
        trustCertificate(fingerprint)
        device.wait(Until.hasObject(By.text(SIGN_IN)), WAIT_MS)
        device.waitForIdle()
        // The last two fields: the sign-in screen keeps the server address in a field above them.
        val fields = device.findObjects(By.clazz(EDIT)).takeLast(2)
        fields.getOrNull(0)?.text = user
        fields.getOrNull(1)?.text = password
        device.findObject(By.text(SIGN_IN))?.click()
        if (!device.wait(Until.hasObject(By.text(TABS)), WAIT_MS) && trustCertificate(fingerprint)) {
            device.findObject(By.text(SIGN_IN))?.click()
            device.wait(Until.hasObject(By.text(TABS)), WAIT_MS)
        }
        if (!device.hasObject(By.text(TABS))) {
            logScreen()
            error("sign-in at $server did not reach the main tabs")
        }
    }

    // The test server's own CA is unknown to the device; the dialog takes the root's fingerprint,
    // the same way a user types it from the web app.
    private fun MacrobenchmarkScope.trustCertificate(fingerprint: String?): Boolean {
        if (fingerprint == null || !device.wait(Until.hasObject(By.text(UNKNOWN)), DIALOG_MS)) return false
        device.findObject(By.text("Without QR code"))?.click()
        val trust = By.text("Trust this certificate")
        device.wait(Until.hasObject(trust), WAIT_MS)
        device.findObject(By.clazz(EDIT).hasAncestor(By.hasDescendant(trust), DIALOG_DEPTH))?.text = fingerprint
        device.findObject(trust)?.click()
        return device.wait(Until.gone(By.text(UNKNOWN)), WAIT_MS)
    }

    // The release build logs nothing; the screen's text is the only trace of where the sign-in stopped.
    private fun MacrobenchmarkScope.logScreen() {
        val dump = java.io.ByteArrayOutputStream().also { device.dumpWindowHierarchy(it) }.toString()
        Regex("(?:text|content-desc)=\"([^\"]+)\"").findAll(dump).forEach { Log.i(TAG, it.groupValues[1]) }
    }

    // A tab redrawn between finding and tapping leaves a stale node; find it again.
    private fun MacrobenchmarkScope.openTab(label: String) {
        repeat(TAP_TRIES) {
            val tab = device.wait(Until.findObject(By.text(label)), DIALOG_MS) ?: return
            try {
                tab.click()
                device.waitForIdle()
                return
            } catch (_: StaleObjectException) {
                device.waitForIdle()
            }
        }
    }

    private companion object {
        /** The release package; the generator runs against the non-minified release build. */
        const val PACKAGE = "ch.brickinventoryapp"
        const val EDIT = "android.widget.EditText"
        const val SIGN_IN = "Sign in"
        const val TABS = "Collection"
        const val UNKNOWN = "Unknown certificate"
        const val WAIT_MS = 15_000L
        const val DIALOG_MS = 5_000L
        const val DIALOG_DEPTH = 8
        const val TAG = "ProfileGenerator"
        const val TAP_TRIES = 3
    }
}
