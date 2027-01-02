package ch.brickinventoryapp.baselineprofile

import android.util.Log
import androidx.benchmark.macro.MacrobenchmarkScope
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.Direction
import androidx.test.uiautomator.StaleObjectException
import androidx.test.uiautomator.Until
import java.util.regex.Pattern

/** The release package; generator and benchmarks run against builds of the release type. */
internal const val PACKAGE = "ch.brickinventoryapp"

/** The test server as instrumentation arguments (`server`, `user`, `password`, `fingerprint`); null without one. */
internal class TestAccount(val server: String, val user: String, val password: String, val fingerprint: String?) {
    companion object {
        fun fromArguments(): TestAccount? {
            val args = InstrumentationRegistry.getArguments()
            val server = args.getString("server") ?: return null
            val user = args.getString("user").orEmpty()
            return TestAccount(server, user, args.getString("password").orEmpty(), args.getString("fingerprint"))
        }
    }
}

// A run that measures the setup screen instead of the tabs would pass unnoticed, so a failed sign-in is red.
// From the second iteration on the app starts signed in.
internal fun MacrobenchmarkScope.signIn(account: TestAccount) {
    device.wait(Until.hasObject(By.text(Pattern.compile("Continue|$TABS"))), WAIT_MS)
    if (device.hasObject(By.text(TABS))) return
    reachServer(account)
    enterServer(account)
    trustCertificate(account.fingerprint)
    device.wait(Until.hasObject(By.text(SIGN_IN)), WAIT_MS)
    device.waitForIdle()
    // The last two fields: the sign-in screen keeps the server address in a field above them.
    val fields = device.findObjects(By.clazz(EDIT)).takeLast(2)
    fields.getOrNull(0)?.text = account.user
    fields.getOrNull(1)?.text = account.password
    tap(By.text(SIGN_IN))
    if (!device.wait(Until.hasObject(By.text(TABS)), WAIT_MS) && trustCertificate(account.fingerprint)) {
        tap(By.text(SIGN_IN))
        device.wait(Until.hasObject(By.text(TABS)), WAIT_MS)
    }
    if (!device.hasObject(By.text(TABS))) {
        error("sign-in at ${account.server} did not reach the main tabs; on screen: ${screenDump()}")
    }
}

// With the first address the setup swaps "Continue" for its filled form, and a tap at that moment is lost. Going on
// regardless would type the user name into the address field, so the next step has to show before anything else.
private fun MacrobenchmarkScope.enterServer(account: TestAccount) {
    val next = By.text(Pattern.compile("$SIGN_IN|$UNKNOWN"))
    repeat(TAP_TRIES) {
        typeInto(account.server)
        device.waitForIdle()
        tap(By.text("Continue"))
        if (device.wait(Until.hasObject(next), WAIT_MS)) return
    }
    error("setup did not accept ${account.server}; on screen: ${screenDump()}")
}

// The test server's own CA is unknown to the device; the dialog takes the root's fingerprint,
// the same way a user types it from the web app.
private fun MacrobenchmarkScope.trustCertificate(fingerprint: String?): Boolean {
    if (fingerprint == null || !device.wait(Until.hasObject(By.text(UNKNOWN)), DIALOG_MS)) return false
    tap(By.text(MANUAL_COMPARE))
    val trust = By.text("Trust this certificate")
    device.wait(Until.hasObject(trust), WAIT_MS)
    device.findObject(By.clazz(EDIT).hasAncestor(By.hasDescendant(trust), DIALOG_DEPTH))?.text = fingerprint
    tap(trust)
    return device.wait(Until.gone(By.text(UNKNOWN)), WAIT_MS)
}

// The release build logs nothing and CI shows only the failure message, not logcat: the screen's texts and
// content descriptions (a spinner, an icon) in the message are the only trace of where a run stopped.
internal fun MacrobenchmarkScope.screenDump(): List<String> {
    val dump = java.io.ByteArrayOutputStream().also { device.dumpWindowHierarchy(it) }.toString()
    val texts = Regex("(?:text|content-desc)=\"([^\"]+)\"").findAll(dump).map { it.groupValues[1] }.toList()
    texts.forEach { Log.i(TAG, it) }
    return texts.take(SHOWN_TEXTS)
}

internal fun MacrobenchmarkScope.openTab(label: String) {
    device.wait(Until.hasObject(By.text(label)), DIALOG_MS)
    tap(By.text(label))
}

// A node redrawn between finding and tapping is stale; find it again. The screen after the tap shows whether it counted.
internal fun MacrobenchmarkScope.tap(target: BySelector) {
    repeat(TAP_TRIES) {
        try {
            device.findObject(target)?.click()
            device.waitForIdle()
            return
        } catch (_: StaleObjectException) {
            device.waitForIdle()
        }
    }
}

/** Types [text] into the screen's first text field; one redrawn between finding and typing is found again, like in tap(). */
internal fun MacrobenchmarkScope.typeInto(text: String) {
    repeat(TAP_TRIES) {
        val field = checkNotNull(device.wait(Until.findObject(By.clazz(EDIT)), WAIT_MS)) { "no text field; on screen: ${screenDump()}" }
        try {
            field.text = text
            return
        } catch (_: StaleObjectException) {
            device.waitForIdle()
        }
    }
    error("the text field kept being redrawn; on screen: ${screenDump()}")
}

/** Opens a set from the gallery by its [name] and waits for its detail (the back arrow, common_back). */
internal fun MacrobenchmarkScope.openSet(name: Pattern) {
    repeat(TAP_TRIES) {
        val tile = checkNotNull(device.wait(Until.findObject(By.text(name)), WAIT_MS)) { "no set tile; on screen: ${screenDump()}" }
        try {
            tile.click()
            if (device.wait(Until.hasObject(By.desc(BACK)), WAIT_MS)) return
        } catch (_: StaleObjectException) {
            device.waitForIdle()
        }
    }
    error("the set's detail did not open; on screen: ${screenDump()}")
}

/** Off the system gesture area at the edges, or a fling turns into back or home. */
internal fun MacrobenchmarkScope.flingList(times: Int) {
    val list = checkNotNull(device.wait(Until.findObject(By.scrollable(true)), WAIT_MS)) { "nothing to scroll" }
    list.setGestureMargin(device.displayWidth / GESTURE_MARGIN_PART)
    repeat(times) {
        list.fling(Direction.DOWN)
        device.waitForIdle()
    }
    list.fling(Direction.UP)
    device.waitForIdle()
}

private const val GESTURE_MARGIN_PART = 5
internal const val BACK = "Back"
internal const val EDIT = "android.widget.EditText"

/**
 * The startup metric pairs reportFullyDrawn (ReportDrawnWhen) with the next RenderThread frame; a list that
 * stands still after it leaves none on the emulator and the iteration fails. A short scroll draws one.
 */
internal fun MacrobenchmarkScope.frameAfterFullyDrawn() {
    device.wait(Until.findObject(By.scrollable(true)), WAIT_MS)?.let {
        try {
            it.scroll(Direction.DOWN, NUDGE)
        } catch (_: StaleObjectException) {
            // Recomposed meanwhile: that drew a frame as well.
        }
    }
    device.waitForIdle()
}

private const val NUDGE = 0.05f
private const val SIGN_IN = "Sign in"
internal const val TABS = "Collection"
private const val UNKNOWN = "Unknown certificate"

// values/strings.xml cert_manual_compare; the generator runs in English.
private const val MANUAL_COMPARE = "No QR code: type the fingerprint"
internal const val WAIT_MS = 15_000L
private const val DIALOG_MS = 5_000L
private const val DIALOG_DEPTH = 8
private const val TAG = "ProfileGenerator"
internal const val TAP_TRIES = 3
private const val SHOWN_TEXTS = 40
