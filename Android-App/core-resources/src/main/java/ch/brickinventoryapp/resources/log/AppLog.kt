package ch.brickinventoryapp.resources.log

import ch.brickinventoryapp.resources.BuildConfig

/** Where the app writes diagnostics. Injected where a class is built by Hilt; [AppLog] elsewhere. */
public interface Logger {
    public fun note(tag: String, text: String)
    public fun warning(tag: String, text: String, error: Throwable? = null)
}

public enum class LogLevel { NOTE, WARNING }

/** The raw destination of one line: Logcat on the device, stderr in a JVM test, a list in a test that reads it. */
public typealias LogSink = (level: LogLevel, tag: String, text: String, error: Throwable?) -> Unit

/**
 * Writes only in a debug build: exception texts carry addresses including the query string, and anyone with adb or
 * a bug report reads Logcat along with it. The gate is fixed at construction, so no caller can open it later.
 */
public class GatedLogger(private val debugBuild: Boolean, private val sink: LogSink) : Logger {
    override fun note(tag: String, text: String) {
        if (debugBuild) sink(LogLevel.NOTE, tag, text, null)
    }

    override fun warning(tag: String, text: String, error: Throwable?) {
        if (debugBuild) sink(LogLevel.WARNING, tag, text, error)
    }
}

/**
 * The app's only place that writes to Logcat (detekt RawLog finds raw writes elsewhere). A static facade stays for
 * code Hilt does not build: TrustManagers, top-level helpers and providers that run while the graph is created. It
 * holds no mutable state, so being global costs no test isolation; a test that reads the log builds a [GatedLogger].
 */
public object AppLog : Logger by GatedLogger(BuildConfig.DEBUG, platformSink())

/**
 * Logcat only exists on the device (java.vm.name is "Dalvik" there, as OkHttp checks). In a JVM test,
 * android.util.Log is a throwing stub; a test should fail on its own rule, not on a log line, so it goes to stderr.
 */
internal fun platformSink(vm: String? = System.getProperty("java.vm.name")): LogSink =
    if (vm == "Dalvik") {
        { level, tag, text, error ->
            if (level == LogLevel.WARNING) android.util.Log.w(tag, text, error) else android.util.Log.i(tag, text)
        }
    } else {
        { level, tag, text, error ->
            System.err.println("$level $tag: $text" + error?.let { " ($it)" }.orEmpty())
        }
    }
