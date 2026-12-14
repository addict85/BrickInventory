package ch.brickinventoryapp.network.util

import ch.brickinventoryapp.core.network.BuildConfig

/**
 * The app's only place that writes to Logcat, and only in a debug build:
 * exception texts carry addresses including the query string, and anyone with
 * adb or a bug report reads Logcat along with it. The detekt rule RawLog finds raw writes elsewhere.
 */
public object AppLog {
    public enum class Level { NOTE, WARNING }

    /**
     * Tests may only silence the log, never open it: a release build writes nothing
     * whatever any caller sets, because the build gate is part of the check itself.
     */
    @Volatile public var muted: Boolean = false

    /** Whether anything is written; [debugBuild] is a parameter only so the release case is testable. */
    internal fun writes(debugBuild: Boolean = BuildConfig.DEBUG): Boolean = debugBuild && !muted

    /** Where to; in a test a list instead of Logcat. */
    @Volatile public var target: (level: Level, tag: String, text: String, error: Throwable?) -> Unit = default()

    /**
     * Logcat only exists on the device (java.vm.name is "Dalvik" there, as OkHttp checks). In a
     * JVM test, android.util.Log is a throwing stub; a test should fail on its own rule, not on
     * a log line. There, the line goes to stderr instead.
     */
    internal fun default(vm: String? = System.getProperty("java.vm.name")): (Level, String, String, Throwable?) -> Unit =
        if (vm == "Dalvik") {
            { level, tag, text, error ->
                if (level == Level.WARNING) android.util.Log.w(tag, text, error) else android.util.Log.i(tag, text)
            }
        } else {
            { level, tag, text, error ->
                System.err.println("$level $tag: $text" + error?.let { " ($it)" }.orEmpty())
            }
        }

    public fun note(tag: String, text: String) {
        if (writes()) target(Level.NOTE, tag, text, null)
    }

    public fun warning(tag: String, text: String, error: Throwable? = null) {
        if (writes()) target(Level.WARNING, tag, text, error)
    }
}
