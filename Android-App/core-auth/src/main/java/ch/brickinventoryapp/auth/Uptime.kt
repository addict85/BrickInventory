package ch.brickinventoryapp.auth

import android.os.SystemClock

/**
 * Monotonic milliseconds for deadlines (app lock, step guard, secret clipboard): deep sleep counts, a changed
 * wall clock moves nothing. A test passes its own; detekt's SystemTime rule keeps SystemClock out of other files.
 */
public fun interface Uptime {
    public fun elapsed(): Long

    public companion object {
        /** The device's clock since boot; the only place in main code that reads it directly. */
        public val Device: Uptime = Uptime { SystemClock.elapsedRealtime() }
    }
}
