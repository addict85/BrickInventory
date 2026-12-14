package ch.brickinventoryapp.offline.room

import android.content.Context
import androidx.room.ExperimentalRoomApi
import androidx.room.Room
import androidx.sqlite.db.framework.FrameworkSQLiteOpenHelperFactory
import androidx.test.core.app.ApplicationProvider
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

/**
 * Locked, the stock database lets go of its key at once when idle, else as soon as the last running
 * operation ends; it does not open again until unlocked. Room's own auto-close timeout is set far
 * beyond the test, so every close seen here is the lock's. Plain SQLite stands in for SQLCipher
 * (Robolectric); EncryptedStockOnTheDeviceTest runs the same on the device with SQLCipher.
 *
 * Counter-checks (each alone, seen red 07.12.2026 on the named assertion):
 *   lock() only marks (no shutDown when idle)        → red “locked and idle, the key goes at once” and
 *                                                      “locked, no access opens the file again”
 *   lock() closes at once regardless of running work → red “open while the write runs”
 *   leave() closes inline at zero, without the grace → red “the running write is not cut off” (Room's
 *                                                      refresh behind the commit hit StockLocked)
 *   leave() schedules no close                       → red “… then the key goes”
 *   enter() and helper() without the locked check    → red “locked, no access opens the file again”
 */
@RunWith(RobolectricTestRunner::class)
class DatabaseLockCloseTest {

    private val ctx = ApplicationProvider.getApplicationContext<Context>()

    @Volatile private var opened = 0
    private lateinit var helper: LaterOpened

    @OptIn(ExperimentalRoomApi::class)
    private val db = InventoryDatabase.build(
        Room.databaseBuilder(ctx, InventoryDatabase::class.java, NAME).openHelperFactory { c ->
            LaterOpened(c.name, { 0L }) {
                opened++
                FrameworkSQLiteOpenHelperFactory().create(c)
            }.also { helper = it }
        }.allowMainThreadQueries(),
        autoCloseMs = TimeUnit.MINUTES.toMillis(10),
    )

    @After
    fun tearDown() {
        helper.unlock()
        db.close()
        ctx.deleteDatabase(NAME)
    }

    private fun write(value: Int) = db.runInTransaction {
        db.openHelper.writableDatabase.execSQL("CREATE TABLE IF NOT EXISTS probe (v INTEGER)")
        db.openHelper.writableDatabase.execSQL("INSERT INTO probe VALUES ($value)")
    }

    private fun latest(): Int = db.openHelper.writableDatabase.query("SELECT max(v) FROM probe").use {
        it.moveToFirst()
        it.getInt(0)
    }

    /** Room refreshes its invalidation tracker in the background after a write; that is a running read too. */
    private fun settle() = Thread.sleep(SETTLE_MS)

    /** Closed within a second: Room's own timeout (ten minutes) plays no part. */
    private fun closesSoon(): Boolean {
        val until = System.nanoTime() + TimeUnit.SECONDS.toNanos(1)
        while (helper.isOpen && System.nanoTime() < until) Thread.sleep(10)
        return !helper.isOpen
    }

    @Test
    fun `locked and idle, the key goes at once, unlocked it opens again`() {
        write(7)
        settle()
        assertTrue(helper.isOpen)
        helper.lock()
        assertFalse("locked and idle, the key goes at once", helper.isOpen)
        helper.unlock()
        assertEquals("unlocked, the data is there again", 7, latest())
        assertEquals(2, opened)
    }

    @Test
    fun `the running write is not cut off, then the key goes`() {
        write(1)
        settle()
        val inside = CountDownLatch(1)
        val release = CountDownLatch(1)
        var failure: Throwable? = null
        val writer = thread {
            runCatching {
                db.runInTransaction {
                    db.openHelper.writableDatabase.execSQL("INSERT INTO probe VALUES (2)")
                    inside.countDown()
                    release.await(5, TimeUnit.SECONDS)
                    db.openHelper.writableDatabase.execSQL("INSERT INTO probe VALUES (3)")
                }
            }.onFailure { failure = it }
        }
        assertTrue(inside.await(5, TimeUnit.SECONDS))
        helper.lock()
        assertTrue("open while the write runs", helper.isOpen)
        release.countDown()
        writer.join()
        assertNull("the running write is not cut off", failure)
        assertTrue("… then the key goes", closesSoon())
        helper.unlock()
        assertEquals(3, latest())
    }

    @Test
    fun `locked, no access opens the file again`() {
        write(4)
        settle()
        helper.lock()
        val read = runCatching { latest() }
        assertTrue("locked, no access opens the file again: ${read.exceptionOrNull()}", read.exceptionOrNull() is StockLocked)
        assertFalse(helper.isOpen)
        assertEquals(1, opened)
        helper.unlock()
        assertEquals(4, latest())
        assertEquals(2, opened)
    }

    private companion object {
        const val NAME = "lock-close.db"
        const val SETTLE_MS = 300L
    }
}
