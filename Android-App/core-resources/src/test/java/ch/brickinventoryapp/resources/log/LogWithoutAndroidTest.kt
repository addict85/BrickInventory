package ch.brickinventoryapp.resources.log

import android.util.Log
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test
import java.io.ByteArrayOutputStream
import java.io.PrintStream

/**
 * Without Android, the wrapper writes to stderr: in JVM tests android.util.Log is a stub
 * that throws, since the unit tests run without isReturnDefaultValues.
 *
 * Counter-checks:
 *   log-always-logcat: platformSink() always picks the Logcat branch → red “without Android a warning ends up …”
 *     (locally with kotlinc against android-all: UnsatisfiedLinkError from Log.w; in CI "not mocked")
 *   release-writes: in GatedLogger.warning() `if (debugBuild)` removed → red “a release logger writes nothing …”
 *   unit-tests-with-default-values: isReturnDefaultValues = true in the convention → red “an
 *     Android method throws …” (only measurable in CI: locally there is no android.jar from AGP)
 */
class LogWithoutAndroidTest {

    @Test
    fun `without Android a warning ends up on stderr, not in logcat`() {
        val before = System.err
        val buffer = ByteArrayOutputStream()
        System.setErr(PrintStream(buffer, true, "UTF-8"))
        try {
            platformSink()(LogLevel.WARNING, "Logout", "Token not revoked", IllegalStateException("gone"))
            platformSink()(LogLevel.NOTE, "OkHttp", "--> GET", null)
        } finally {
            System.setErr(before)
        }
        assertEquals(
            listOf("WARNING Logout: Token not revoked (java.lang.IllegalStateException: gone)", "NOTE OkHttp: --> GET"),
            buffer.toString("UTF-8").lines().filter { it.isNotBlank() },
        )
    }

    @Test
    fun `a release logger writes nothing, a debug logger everything`() {
        val written = mutableListOf<String>()
        val sink: LogSink = { level, tag, text, error -> written += "$level $tag $text ${error?.message.orEmpty()}" }

        GatedLogger(debugBuild = false, sink).run {
            warning("PriceAlert", "Fetch failed", RuntimeException("https://nas/api?token=geheim"))
            note("OkHttp", "--> GET https://nas/api/v2/sets")
        }
        assertEquals(emptyList<String>(), written)

        GatedLogger(debugBuild = true, sink).run {
            warning("PriceAlert", "Fetch failed")
            note("OkHttp", "--> GET")
        }
        assertEquals(listOf("WARNING PriceAlert Fetch failed ", "NOTE OkHttp --> GET "), written)
    }

    @Test
    fun `an Android method throws in the JVM test instead of silently returning a default value`() {
        assertThrows(Throwable::class.java) { Log.i("Probe", "without Robolectric") }
    }
}
