package ch.brickinventoryapp.offline.room

import android.content.Context
import androidx.room.ExperimentalRoomApi
import androidx.room.Room
import androidx.sqlite.db.framework.FrameworkSQLiteOpenHelperFactory
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.offline.Editing
import kotlinx.coroutines.CoroutineExceptionHandler
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.withTimeoutOrNull
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

/**
 * A flow on the stock collected while the device is locked waits for unlocking instead of ending with
 * StockLocked in its collector's scope: the outbox notices collect for the whole process, and an
 * exception there ends the app.
 *
 * Counter-checks (seen red 10.12.2026, each alone):
 *   `.acrossDeviceLock(gate)` at RoomOutbox.count removed → red “locked, the collector does not fail”
 *   (StockLocked reaches the handler)
 *   in LaterOpened.lock() `gate.open.value = false` removed → red “locked, the gate is shut”
 *   in acrossDeviceLock() `if (locked)` negated → red “locked, the flow waits instead of retrying” (it
 *   retries without pause)
 */
@RunWith(RobolectricTestRunner::class)
class StockFlowAcrossLockTest {

    private val ctx = ApplicationProvider.getApplicationContext<Context>()
    private val gate = StockGate()
    private lateinit var helper: LaterOpened

    @OptIn(ExperimentalRoomApi::class)
    private val db = InventoryDatabase.build(
        Room.databaseBuilder(ctx, InventoryDatabase::class.java, NAME).openHelperFactory { c ->
            LaterOpened(c.name, { 0L }, gate) { FrameworkSQLiteOpenHelperFactory().create(c) }.also { helper = it }
        },
        autoCloseMs = TimeUnit.MINUTES.toMillis(10),
    )
    private val outbox = RoomOutbox(db, gate)

    @After
    fun tearDown() {
        helper.unlock()
        db.close()
        ctx.deleteDatabase(NAME)
    }

    @Test
    fun `locked, the count waits for unlocking and then shows the current rows`() = runBlocking {
        outbox.enqueue("a", Editing.SetQuantity("10001-1", 1), now = 1, key = "k-1")
        helper.lock()
        // Room still refreshes behind the write; the stock closes as soon as that ends (DatabaseLockCloseTest).
        val until = System.nanoTime() + TimeUnit.SECONDS.toNanos(1)
        while (helper.isOpen && System.nanoTime() < until) Thread.sleep(10)
        assertFalse("locked, the stock closes", helper.isOpen)
        assertFalse("locked, the gate is shut", gate.open.value)
        var failure: Throwable? = null
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO + CoroutineExceptionHandler { _, e -> failure = e })
        val counts = Channel<Int>(Channel.UNLIMITED)
        scope.launch { outbox.count("a").collect { counts.send(it) } }
        try {
            assertNull("locked, nothing is read", withTimeoutOrNull(WAIT_MS) { counts.receive() })
            assertNull("locked, the collector does not fail", failure)
            helper.unlock()
            assertEquals("unlocked, the rows come", 1, withTimeout(WAIT_MS * 10) { counts.receive() })
            outbox.enqueue("a", Editing.SetQuantity("10002-1", 1), now = 2, key = "k-2")
            assertEquals("and later changes too", 2, withTimeout(WAIT_MS * 10) { counts.receive() })
        } finally {
            scope.cancel()
        }
    }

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
        const val NAME = "lock-flow.db"
        const val WAIT_MS = 500L
    }
}
