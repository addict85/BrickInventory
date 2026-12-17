package ch.brickinventoryapp.model.time

/**
 * Wall time from one seam: Hilt hands out [System], a test passes its own and decides what "now" is.
 * detekt's SystemTime rule keeps System.currentTimeMillis out of main code, so no class bypasses the seam.
 * Monotonic deadlines (app lock, step guard) use core-auth's Uptime instead: a changed wall clock must not move them.
 */
public fun interface Clock {
    /** Milliseconds since the epoch: what is stored, shown and compared with the server's time. */
    public fun now(): Long

    public companion object {
        /** The device's wall clock; the only place in main code that reads it directly. */
        public val System: Clock = Clock { java.lang.System.currentTimeMillis() }
    }
}
