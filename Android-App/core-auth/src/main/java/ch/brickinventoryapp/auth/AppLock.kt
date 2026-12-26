package ch.brickinventoryapp.auth

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * Locks the app after the chosen minutes in the background. [clock] is monotonic, so a changed clock extends nothing
 * and the count survives the process; [devicesStart] (BOOT_COUNT) detects the restart that resets it.
 */
public class AppLock(
    private val clock: () -> Long,
    private val store: Store,
    /**
     * True at the first [inForeground] of the process and never again; only then does a missing background time mean
     * that the last process ended in front. Inside a process a second activity comes to the front without one too.
     */
    private val processStart: () -> Boolean = { false },
    /**
     * Confirms a weaker lock before it applies (the activity's [StepGuard]). Without one, only stricter choices
     * pass: otherwise whoever briefly holds the unlocked phone would turn the lock off in its own settings.
     */
    private val confirmWeaker: (next: () -> Unit) -> Unit = {},
    private val devicesStart: () -> Int? = { null },
) {

    /** Per device; [minutes] 0 means off. [locked] lives here, so rotating or ending the process doesn't unlock. */
    public interface Store {
        public fun minutes(): Int
        public fun setMinutes(minutes: Int)
        public fun backgroundSince(): Long?
        public fun rememberBackground(since: Long?)
        public fun backgroundStart(): Int?
        public fun rememberBackgroundStart(start: Int?)
        public fun locked(): Boolean
        public fun setLocked(on: Boolean)
    }

    private val _minutes = MutableStateFlow(store.minutes())
    public val minutes: StateFlow<Int> = _minutes.asStateFlow()

    private val _locked = MutableStateFlow(store.locked())
    public val locked: StateFlow<Boolean> = _locked.asStateFlow()

    /** A shorter deadline applies at once; off or a longer one only after [confirmWeaker]. */
    public fun setMinutes(minutes: Int) {
        if (minutes == _minutes.value) return
        if (stricter(minutes, _minutes.value)) apply(minutes) else confirmWeaker { apply(minutes) }
    }

    private fun apply(minutes: Int) {
        store.setMinutes(minutes)
        _minutes.value = minutes
    }

    /** onStop: an already locked app doesn't keep its earlier timestamp, it stays locked. */
    public fun inBackground() {
        if (_locked.value) return
        store.rememberBackgroundStart(devicesStart())
        store.rememberBackground(clock())
    }

    /**
     * onStart (also after a restart of the process). In front the device start stays remembered without a time: if the
     * process ends there without onStop, the next one finds no time to count from and locks.
     */
    public fun inForeground() {
        val coldStart = processStart()
        val since = store.backgroundSince()
        val start = store.backgroundStart()
        store.rememberBackground(null)
        store.rememberBackgroundStart(devicesStart() ?: UNKNOWN_START)
        val deadline = _minutes.value * MINUTE_MS
        if (since == null) {
            // Neither is there on a fresh install or after an update from an older version: nothing to lock for.
            if (coldStart && start != null && deadline > 0) set(true)
            return
        }
        val now = clock()
        // After a device restart the clock starts at zero: whether the deadline expired is open.
        // An unreadable counter counts as a different start; without a remembered one (older store), only the clock counts.
        val restarted = start != null && devicesStart() != start
        if (deadline > 0 && (restarted || now < since || now - since >= deadline)) set(true)
    }

    public fun unlocked(): Unit = set(false)

    /** Strict mode: the data key needs an authentication again, so the app asks for one right away. */
    public fun lockNow(): Unit = set(true)

    private fun set(on: Boolean) {
        store.setLocked(on)
        _locked.value = on
    }

    public companion object {
        public const val MINUTE_MS: Long = 60_000L

        /** Stands for „was in front“ where the system gives no boot counter. */
        private const val UNKNOWN_START = 0

        /** Does [new] lock at least as soon as [old]? 0 is off and thus the weakest. */
        internal fun stricter(new: Int, old: Int): Boolean = new != 0 && (old == 0 || new <= old)

        /** The choice in settings; 0 is off. */
        public val CHOICE: List<Int> = listOf(0, 1, 5, 15, 30)

        /** The default for a fresh install with a screen lock. */
        public const val DEFAULT_MINUTES: Int = 5

        /**
         * Freshly installed and with a screen lock: on. An update changes nothing the user
         * had before; without a screen lock there would be nothing to unlock with.
         */
        public fun default(newInstalled: Boolean, deviceSecured: Boolean): Int =
            if (newInstalled && deviceSecured) DEFAULT_MINUTES else 0

        /**
         * Whether the widget hides monetary values: locked, or already in the
         * background with the lock turned on. The widget isn't redrawn when the deadline expires; if it
         * waited for that, the amounts would sit exposed on the home screen until the next run.
         */
        public fun hiddenWidget(store: Store): Boolean =
            store.locked() || store.minutes() > 0 && store.backgroundSince() != null
    }
}
