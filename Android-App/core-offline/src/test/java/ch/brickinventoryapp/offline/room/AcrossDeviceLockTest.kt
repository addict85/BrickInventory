package ch.brickinventoryapp.offline.room

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.cancel
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.withTimeoutOrNull
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.atomic.AtomicInteger

/**
 * acrossDeviceLock() on its own, without Room: locked it waits for the gate instead of retrying, and only
 * StockLocked is retried. Plain JUnit, so the mutation run (pitest) counts it; StockFlowAcrossLockTest
 * covers the same with Room under Robolectric.
 *
 * Counter-check (seen red 10.12.2026): in acrossDeviceLock() `if (locked)` negated → red “locked, the flow
 * waits instead of retrying” (329508 attempts instead of 1).
 */
class AcrossDeviceLockTest {

    @Test
    fun `locked, the flow waits instead of retrying, and other failures pass through`() = runBlocking {
        val shut = StockGate().apply { open.value = false }
        val attempts = AtomicInteger()
        val values = Channel<Int>(Channel.UNLIMITED)
        // Its own scope: a flow retrying without pause never suspends, and a child would keep the test waiting.
        val scope = CoroutineScope(Dispatchers.IO)
        scope.launch {
            flow {
                attempts.incrementAndGet()
                if (!shut.open.value) throw StockLocked()
                emit(attempts.get())
            }.acrossDeviceLock(shut).collect { values.send(it) }
        }
        try {
            assertNull(withTimeoutOrNull(WAIT_MS) { values.receive() })
            assertEquals("locked, the flow waits instead of retrying", 1, attempts.get())
            shut.open.value = true
            assertEquals("unlocked, it starts over once", 2, withTimeout(WAIT_MS * 10) { values.receive() })
        } finally {
            scope.cancel()
        }
        val other = runCatching { flow<Int> { throw IllegalStateException("x") }.acrossDeviceLock(shut).collect {} }
        assertTrue("another failure is not swallowed", other.exceptionOrNull() is IllegalStateException)
    }

    private companion object {
        const val WAIT_MS = 500L
    }
}
