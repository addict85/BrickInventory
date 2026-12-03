package ch.brickinventoryapp.auth

/**
 * How long a confirmation via the screen lock stays valid. Whoever just confirmed is not asked again for the
 * next steps (reveal PIN, then copy); once the app leaves the foreground, it no longer counts ([forgetNow]).
 * [clock] runs monotonically (SystemClock.elapsedRealtime), a changed clock extends nothing.
 */
public class ConfirmationDeadline(private val durationMs: Long = DURATION_MS, private val clock: () -> Long) {
    private var until: Long? = null

    public fun applies(): Boolean = until?.let { clock() < it } == true

    public fun confirmed() { until = clock() + durationMs }

    public fun forgetNow() { until = null }

    public companion object {
        public const val DURATION_MS: Long = 60_000L
    }
}
