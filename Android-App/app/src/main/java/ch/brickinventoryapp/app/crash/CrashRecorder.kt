package ch.brickinventoryapp.app.crash

import android.app.ActivityManager
import android.app.ApplicationExitInfo
import android.os.Build
import ch.brickinventoryapp.model.time.Clock
import ch.brickinventoryapp.model.util.CrashReports
import java.io.File
import java.io.InputStream
import java.time.Instant
import kotlin.math.abs

/**
 * Keeps the last crashes as small text files in [dir], on this device only. The person has no adb: a report they
 * can read and share themselves is the only way to learn why the app ended. [version] is „name (code)“.
 * Plaintext on purpose: the handler runs before Hilt and the Keystore, and a crash there is the one most worth a
 * report. It therefore holds no exception messages (they can carry server answers, names, set numbers), only
 * classes and frames, and sign-out deletes it (DevicesCleanup).
 */
internal class CrashRecorder(
    private val dir: File,
    private val version: String,
    private val clock: () -> Long = Clock.System::now,
) : CrashReports {

    /** Before anything else runs; the previous handler still ends the process as before. */
    fun install() {
        val previous = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, error ->
            // Recording must never replace the crash with one of its own.
            val _ = runCatching { record(JAVA, thread.name, traceWithoutMessages(error)) }
            previous?.uncaughtException(thread, error)
        }
    }

    /**
     * Native crashes and ANRs never reach the handler; the system keeps them as exit records (API 30). Each one is
     * taken once ([SEEN] holds the newest timestamp taken). A Java crash the handler already recorded with its full
     * trace is not taken twice; one it missed (before install, another process) comes from here.
     */
    fun takeExitReasons(activityManager: ActivityManager, packageName: String) {
        val seenFile = File(dir, SEEN)
        val seen = runCatching { seenFile.readText().trim().toLong() }.getOrDefault(0L)
        val fresh = activityManager.getHistoricalProcessExitReasons(packageName, 0, EXIT_RECORDS)
            .filter { it.timestamp > seen && it.reason in KINDS }
            .filterNot { it.reason == ApplicationExitInfo.REASON_CRASH && recordedNear(it.timestamp) }
            .sortedBy { it.timestamp }
        for (info in fresh) {
            val kind = KINDS.getValue(info.reason)
            // A native tombstone is binary protobuf; only an ANR's trace is text worth reading.
            val trace = if (info.reason == ApplicationExitInfo.REASON_ANR) {
                runCatching { info.traceInputStream?.let(::head)?.let(::ownFramesOnly) }.getOrNull()
            } else {
                null
            }
            // A crash's description is „Class: message“; the message stays out as in the handler.
            val description = if (info.reason == ApplicationExitInfo.REASON_CRASH) {
                info.description?.substringBefore(
                    ':'
                )
            } else {
                info.description
            }
            record(kind, null, listOfNotNull(description, trace).joinToString("\n\n"), info.timestamp)
        }
        fresh.lastOrNull()?.let {
            dir.mkdirs()
            seenFile.writeText(it.timestamp.toString())
        }
    }

    override fun recordFailure(thread: String?, error: Throwable) {
        record(BACKGROUND, thread, traceWithoutMessages(error))
    }

    fun record(kind: String, thread: String?, body: String, at: Long = clock()) {
        dir.mkdirs()
        val text = buildString {
            appendLine("BrickInventory crash report")
            appendLine("Time: ${Instant.ofEpochMilli(at)}")
            appendLine("Kind: $kind")
            appendLine("App: $version")
            appendLine("Android: ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT}), ${Build.MANUFACTURER} ${Build.MODEL}")
            thread?.let { appendLine("Thread: ${withoutAddresses(it)}") }
            appendLine()
            append(withoutAddresses(body))
        }.take(MAX_CHARS)
        File(dir, "$PREFIX$at.txt").writeText(text)
        reports().drop(KEEP).forEach { it.delete() }
    }

    private fun recordedNear(at: Long): Boolean = reports().any { abs(stamp(it) - at) < SAME_CRASH_MS }

    private fun stamp(f: File): Long = f.name.removePrefix(PREFIX).removeSuffix(".txt").toLongOrNull() ?: 0L

    /** Newest first. */
    private fun reports(): List<File> =
        dir.listFiles { f -> f.name.startsWith(PREFIX) }.orEmpty().sortedByDescending(::stamp)

    override fun latest(): String? = reports().firstOrNull()?.let { runCatching { it.readText() }.getOrNull() }

    override fun delete() {
        reports().forEach { it.delete() }
    }

    /** At most [RAW_TRACE_CHARS]: enough for every thread before trimming; readNBytes would need API 33. */
    private fun head(stream: InputStream): String = stream.bufferedReader().use { r ->
        val buf = CharArray(RAW_TRACE_CHARS)
        var n = 0
        while (n < buf.size) {
            val k = r.read(buf, n, buf.size - n)
            if (k < 0) break
            n += k
        }
        String(buf, 0, n)
    }

    companion object {
        /**
         * OkHttp names a running call's thread „OkHttp https://host/path“, and an ANR trace lists every thread: the
         * self-hosted server's name (often a home DynDNS) would stand in a report the person shares publicly.
         */
        fun withoutAddresses(text: String): String = ADDRESS.replace(text, "[address]")

        /**
         * An ANR trace lists every thread with every frame, the system's and the libraries' included, plus the
         * device's build and memory. Only the thread headers (who blocked whom) and the app's own frames tell
         * something about the app; the rest is device detail a shared report does not need. Skipped frames are counted.
         */
        fun ownFramesOnly(trace: String): String = buildString {
            var skipped = 0
            fun flush() {
                if (skipped > 0) appendLine("  … $skipped frames outside the app")
                skipped = 0
            }
            for (line in trace.lineSequence()) {
                val frame = line.trimStart()
                when {
                    line.startsWith('"') -> {
                        flush()
                        appendLine(line.trimEnd())
                    }
                    frame.startsWith("at $OWN_PACKAGE") -> {
                        flush()
                        appendLine("  $frame")
                    }
                    frame.startsWith("at ") || frame.startsWith("native: ") -> skipped++
                }
            }
            flush()
        }

        /** Like stackTraceToString(), causes and suppressed included, but each throwable only by its class. */
        fun traceWithoutMessages(error: Throwable): String = buildString {
            val seen = HashSet<Throwable>()
            fun add(t: Throwable, caption: String, indent: String) {
                if (!seen.add(t)) {
                    appendLine("$indent$caption[CIRCULAR REFERENCE: ${t.javaClass.name}]")
                    return
                }
                appendLine("$indent$caption${t.javaClass.name}")
                t.stackTrace.forEach { appendLine("$indent\tat $it") }
                t.suppressed.forEach { add(it, "Suppressed: ", "$indent\t") }
                t.cause?.let { add(it, "Caused by: ", indent) }
            }
            add(error, "", "")
        }

        private val ADDRESS = Regex("""[A-Za-z][A-Za-z0-9+.-]*://[^\s"']*""")
        const val JAVA = "crash"
        const val BACKGROUND = "background failure"
        private const val PREFIX = "crash-"
        private const val SEEN = "exit-seen"
        private const val KEEP = 3
        private const val MAX_CHARS = 64 * 1024
        private const val RAW_TRACE_CHARS = 512 * 1024
        private const val OWN_PACKAGE = "ch.brickinventoryapp."
        private const val EXIT_RECORDS = 10
        private const val SAME_CRASH_MS = 60_000L
        private val KINDS = mapOf(
            ApplicationExitInfo.REASON_CRASH to JAVA,
            ApplicationExitInfo.REASON_CRASH_NATIVE to "native crash",
            ApplicationExitInfo.REASON_ANR to "app not responding",
        )
    }
}
