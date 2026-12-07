package ch.brickinventoryapp.model.util

/**
 * The crash reports kept on this device, newest first in [latest]. Nothing leaves the device unless the person
 * shares a report themselves; without adb that is the only way to see why the app ended.
 */
public interface CrashReports {
    /** The newest report as text, or null if none is kept. */
    public fun latest(): String?

    /** Removes every kept report. */
    public fun delete()

    /** No reports at all: previews, screenshots, tests without a recorder. */
    public object None : CrashReports {
        override fun latest(): String? = null
        override fun delete(): Unit = Unit
    }
}
