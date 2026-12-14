package ch.brickinventoryapp.offline.room

import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit

/**
 * When the stock database may run and when it must close for the device lock. An open SQLCipher
 * database holds its key, so locked it closes as soon as no operation runs; a running transaction
 * is never cut off. Every change goes through [on] under this object's monitor, so a lock, an
 * operation's end and the delayed close cannot interleave.
 */
internal class StockLock(
    /** The device's own lock state: ACTION_USER_PRESENT reaches a cached process late or never. */
    private val deviceLocked: () -> Boolean,
    /** Whether a helper (and with it the key) is held right now. */
    private val isOpen: () -> Boolean,
    private val gate: StockGate,
    private val close: () -> Unit,
    /** Runs the delayed close; Room still schedules its invalidation refresh right behind a commit. */
    private val afterGrace: (Runnable) -> Unit = { closer.schedule(it, CLOSE_AFTER_MS, TimeUnit.MILLISECONDS) },
) {
    internal enum class Phase {
        OPEN,

        /** Locked, but operations still run or the grace after the last has not passed. */
        LOCKED_BUSY,

        /** Locked and closed: a new operation would reopen the file with the key, so it fails. */
        LOCKED_CLOSED,
    }

    /** [running] counts transactions, open cursors and single statements, the windows Room's auto-close counts. */
    internal data class State(val phase: Phase, val running: Int) {
        val locked: Boolean get() = phase != Phase.OPEN
    }

    private enum class Event { LOCK, UNLOCK, MAY_OPEN, ENTER, LEAVE, GRACE_OVER, ROOM_CLOSED }

    @Volatile var state: State = State(Phase.OPEN, 0)
        private set

    fun lock() {
        on(Event.LOCK)
    }

    fun unlock() {
        on(Event.UNLOCK)
    }

    /** Before generating a helper: false while the device is still locked. */
    fun mayOpen(): Boolean = on(Event.MAY_OPEN)

    /** A new operation; on the closed file while locked it fails instead of reopening it. */
    fun enter() {
        if (!on(Event.ENTER)) throw StockLocked()
    }

    fun leave() {
        on(Event.LEAVE)
    }

    /** Room's auto-close: by its own count nothing runs, so a count of ours left over is stale. */
    fun roomClosed() {
        on(Event.ROOM_CLOSED)
    }

    /** The only place the state changes; false when the event is refused and nothing changed. */
    private fun on(event: Event): Boolean = synchronized(this) {
        val next = next(state, event) ?: return false
        state = next
        gate.open.value = !next.locked
        if (next.phase == Phase.LOCKED_CLOSED && event in CLOSING) close()
        if (event == Event.LEAVE && next.locked && next.running == 0) afterGrace { on(Event.GRACE_OVER) }
        true
    }

    private fun next(now: State, event: Event): State? = when (event) {
        Event.LOCK -> now.copy(phase = if (now.running == 0) Phase.LOCKED_CLOSED else Phase.LOCKED_BUSY)
        Event.UNLOCK -> now.copy(phase = Phase.OPEN)
        Event.MAY_OPEN -> if (stillLocked(now)) null else now.copy(phase = Phase.OPEN)
        Event.ENTER -> when {
            !now.locked -> now.copy(running = now.running + 1)
            isOpen() -> State(Phase.LOCKED_BUSY, now.running + 1)
            stillLocked(now) -> null
            else -> State(Phase.OPEN, now.running + 1)
        }
        // An operation counted before Room's close ends after it: that count is already gone.
        Event.LEAVE -> if (now.running == 0) null else now.copy(running = now.running - 1)
        Event.GRACE_OVER -> if (now.locked && now.running == 0) now.copy(phase = Phase.LOCKED_CLOSED) else null
        Event.ROOM_CLOSED -> State(if (now.locked) Phase.LOCKED_CLOSED else Phase.OPEN, 0)
    }

    private fun stillLocked(now: State) = now.locked && deviceLocked()

    private companion object {
        val CLOSING = setOf(Event.LOCK, Event.GRACE_OVER, Event.ROOM_CLOSED)

        const val CLOSE_AFTER_MS = 100L

        val closer: ScheduledExecutorService by lazy {
            Executors.newSingleThreadScheduledExecutor { r -> Thread(r, "stock-lock-close").apply { isDaemon = true } }
        }
    }
}
