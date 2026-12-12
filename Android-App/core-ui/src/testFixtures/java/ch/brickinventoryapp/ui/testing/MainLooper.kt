package ch.brickinventoryapp.ui.testing

import android.os.Looper
import org.robolectric.Shadows.shadowOf

/**
 * Drives the main looper until [ready] holds and three further rounds change neither requests
 * nor state. The sample world responds in ticks (PathServer.onTick), the
 * sample images load on the main looper: everything runs in these rounds, without a wall clock.
 * Only a transport error comes from elsewhere: Retrofit rethrows it via Dispatchers.Default, so
 * after the rounds a short wall-clock grace lets that thread finish under CI load.
 */
fun driveUntil(name: String, requests: () -> Int = { 0 }, condition: () -> Any? = { null }, ready: () -> Boolean) {
    var calm = 0
    var last = requests()
    var rounds = 0
    val graceEnd = System.nanoTime() + GRACE_NANOS
    while (rounds < AT_MOST_ROUNDS || System.nanoTime() < graceEnd) {
        shadowOf(Looper.getMainLooper()).idle()
        val now = requests()
        calm = if (now == last && ready()) calm + 1 else 0
        last = now
        if (calm >= CALM_ROUNDS) return
        if (++rounds >= AT_MOST_ROUNDS) Thread.sleep(GRACE_STEP_MS)
    }
    throw AssertionError("$name: not ready after $AT_MOST_ROUNDS rounds of the main looper: ${condition()}")
}

private const val AT_MOST_ROUNDS = 200
private const val CALM_ROUNDS = 3
private const val GRACE_NANOS = 5_000_000_000L
private const val GRACE_STEP_MS = 10L
