package ch.brickinventoryapp.app

import android.app.ActivityManager
import android.app.ApplicationExitInfo
import android.content.Context
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.app.crash.CrashRecorder
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowActivityManager.ApplicationExitInfoBuilder
import java.io.File

/**
 * The crash report on the device: the handler writes the trace with its causes (classes and frames, no messages)
 * and then hands the crash on unchanged; ANRs and native crashes come from the system's exit records, each once; only the last three stay.
 *
 * Counter-checks (each alone, seen red):
 *   install() without `previous?.uncaughtException` → red “the previous handler still ends the process”
 *   record() without its write                        → red “a report is kept” (and the count of three)
 *   takeExitReasons() without the SEEN marker         → red “an exit record is taken once”
 *   the handler back on stackTraceToString()           → red “no exception message reaches the report”
 *   record() without withoutAddresses()                → red “no server address reaches the report” (seen red 13.12.2026)
 *   takeExitReasons() without ownFramesOnly()          → red “an ANR keeps only thread headers and the app's own
 *                                                        frames” (20.12.2026, not yet run; the build fingerprint and
 *                                                        android.os frames stay)
 *   ownFramesOnly() dropping thread headers without own frames → red there too (the "Signal Catcher" header missing)
 *   recordFailure() on stackTraceToString() instead of traceWithoutMessages() → red “a survived failure is kept …”
 *
 * A plain Application: BrickInventoryApp takes the exit records itself in the background at start and could read an
 * ANR's trace stream before the test does (red on CI, 20.12.2026, depending on timing).
 */
@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class)
class CrashRecorderTest {

    private val ctx: Context = ApplicationProvider.getApplicationContext()
    private val dir = File(ctx.noBackupFilesDir, "crash-test")
    private var clock = 1_800_000_000_000L
    private val recorder = CrashRecorder(dir, "9.9 (99)") { clock }
    private val before = Thread.getDefaultUncaughtExceptionHandler()

    @Before fun clean() { dir.deleteRecursively() }

    @After fun restore() {
        Thread.setDefaultUncaughtExceptionHandler(before)
        dir.deleteRecursively()
    }

    @Test
    fun `a survived failure is kept as a report without its message`() {
        recorder.recordFailure("DefaultDispatcher-worker-1", IllegalStateException("https://nas/api?token=geheim"))

        val report = recorder.latest().orEmpty()
        assertTrue(report, report.contains("Kind: background failure") && report.contains("java.lang.IllegalStateException"))
        assertTrue("no exception message reaches the report: $report", "geheim" !in report)
    }

    @Test
    fun `the handler writes the trace and hands the crash on`() {
        val handed = mutableListOf<Throwable>()
        Thread.setDefaultUncaughtExceptionHandler { _, e -> handed += e }
        recorder.install()
        val crash = IllegalStateException("Unreadable ResponseBody", java.io.IOException("stream reset"))
        Thread.getDefaultUncaughtExceptionHandler()!!.uncaughtException(Thread("OkHttp Dispatcher"), crash)

        assertEquals("the previous handler still ends the process", listOf<Throwable>(crash), handed)
        val report = recorder.latest()
        assertNotNull("a report is kept", report)
        assertTrue(
            "the report holds the trace with its cause",
            report!!.contains("java.lang.IllegalStateException") &&
                report.contains("Caused by: java.io.IOException") && report.contains("\tat ch.brickinventoryapp.app.CrashRecorderTest")
        )
        assertTrue(
            "no exception message reaches the report: $report",
            "Unreadable ResponseBody" !in report && "stream reset" !in report
        )
        assertTrue("version and thread", report.contains("App: 9.9 (99)") && report.contains("Thread: OkHttp Dispatcher"))
    }

    @Test
    fun `no server address reaches the report, neither from a thread name nor from an ANR trace`() {
        Thread.setDefaultUncaughtExceptionHandler { _, _ -> }
        recorder.install()
        val call = Thread("OkHttp https://brick.fritz.box:8443/api/v2/sets?search=falcon")
        Thread.getDefaultUncaughtExceptionHandler()!!.uncaughtException(call, IllegalStateException())
        val crash = recorder.latest()!!
        assertTrue(crash, "Thread: OkHttp [address]" in crash && "fritz.box" !in crash)

        clock += 1_000
        recorder.record("app not responding", null, "\"OkHttp https://brick.fritz.box/api/v2/me\" prio=5 tid=21 Native\n  at sun.nio.ch")
        val anr = recorder.latest()!!
        assertTrue(anr, "fritz.box" !in anr && "\"OkHttp [address]\" prio=5" in anr && "at sun.nio.ch" in anr)
    }

    @Test
    fun `only the last three stay, delete removes them`() {
        repeat(5) { i ->
            clock += 1_000
            recorder.record(CrashRecorder.JAVA, "main", "crash $i")
        }
        assertEquals(3, dir.listFiles { f -> f.name.startsWith("crash-") }!!.size)
        assertTrue("the newest first", recorder.latest()!!.endsWith("crash 4"))
        recorder.delete()
        assertNull(recorder.latest())
    }

    @Test
    fun `an ANR from the system's exit records is taken once`() {
        val am = ctx.getSystemService(ActivityManager::class.java)
        shadowOf(am).addApplicationExitInfo(
            ApplicationExitInfoBuilder.newBuilder()
                .setProcessName(ctx.packageName).setReason(ApplicationExitInfo.REASON_ANR).setTimestamp(clock - 5_000)
                .setDescription("Input dispatching timed out").setTraceInputStream("\"main\" prio=5 tid=1 Blocked".byteInputStream())
                .build()
        )
        recorder.takeExitReasons(am, ctx.packageName)
        val report = recorder.latest()!!
        assertTrue(
            report,
            report.contains("Kind: app not responding") && report.contains("Input dispatching timed out") &&
                report.contains("tid=1 Blocked")
        )
        recorder.delete()
        recorder.takeExitReasons(am, ctx.packageName)
        assertNull("an exit record is taken once", recorder.latest())
    }

    @Test
    fun `an ANR keeps only thread headers and the app's own frames`() {
        val trace = """
            ----- pid 4711 at 2026-12-20 10:00:00.000 -----
            Cmd line: ch.brickinventoryapp
            Build fingerprint: 'google/husky/husky:15/AP4A/1234:user/release-keys'
            Heap: 12% free, 40MB/46MB
            DALVIK THREADS (2):
            "main" prio=5 tid=1 Blocked
              | group="main" sCount=1 ucsCount=0 flags=1 obj=0x72a1 self=0xb400
              | sysTid=4711 nice=-10 cgrp=top-app sched=0/0 handle=0x7f
              at ch.brickinventoryapp.app.Waiting.hold(Waiting.kt:12)
              - waiting to lock <0x0f2a> (a java.lang.Object) held by thread 21
              at android.os.Handler.handleCallback(Handler.java:942)
              at android.os.Looper.loop(Looper.java:288)
              native: #00 pc 000a1b2c  /apex/com.android.runtime/lib64/bionic/libc.so (syscall+28)

            "Signal Catcher" daemon prio=10 tid=2 Runnable
              native: #00 pc 000c3d4e  /system/lib64/libart.so (art::DumpNativeStack+104)
        """.trimIndent()
        val am = ctx.getSystemService(ActivityManager::class.java)
        shadowOf(am).addApplicationExitInfo(
            ApplicationExitInfoBuilder.newBuilder()
                .setProcessName(ctx.packageName).setReason(ApplicationExitInfo.REASON_ANR).setTimestamp(clock - 5_000)
                .setDescription("Input dispatching timed out").setTraceInputStream(trace.byteInputStream())
                .build()
        )
        recorder.takeExitReasons(am, ctx.packageName)
        val report = recorder.latest()!!
        assertTrue(report, "\"main\" prio=5 tid=1 Blocked" in report && "at ch.brickinventoryapp.app.Waiting.hold" in report)
        assertTrue("a thread without own frames keeps its header: $report", "\"Signal Catcher\" daemon" in report)
        assertTrue("skipped frames are counted: $report", "… 3 frames outside the app" in report)
        for (detail in listOf("Build fingerprint", "Heap:", "android.os.Handler", "libc.so", "sysTid", "0x0f2a")) {
            assertTrue("$detail reaches the report: $report", detail !in report)
        }
    }
}
