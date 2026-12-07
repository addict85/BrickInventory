package ch.brickinventoryapp.offline.room

import android.content.Context
import androidx.room.ExperimentalRoomApi
import androidx.room.Room
import androidx.sqlite.db.framework.FrameworkSQLiteOpenHelperFactory
import androidx.test.core.app.ApplicationProvider
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.shadows.ShadowSystemClock
import java.io.IOException
import java.time.Duration
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

/**
 * Locked, the stock database lets go of its key once Room has closed it for being idle, and opens again
 * on the next use after unlocking. A write that is still running when the device locks finishes first.
 * Plain SQLite stands in for SQLCipher (Robolectric); [locked] stands for the Keystore refusing the key.
 *
 * Counter-checks (each alone, seen red on the named assertion):
 *   dropWhenClosed() does nothing                    → red “locked and idle, the key is gone”
 *   dropWhenClosed() closes the helper at once        → red “the running write is not cut off”
 *   InventoryDatabase.build without setAutoCloseTimeout → red “locked and idle, the key is gone”
 */
@RunWith(RobolectricTestRunner::class)
class DatabaseLockCloseTest {

    private val ctx = ApplicationProvider.getApplicationContext<Context>()
    @Volatile private var locked = false
    @Volatile private var opened = 0
    private lateinit var helper: LaterOpened

    @OptIn(ExperimentalRoomApi::class)
    private val db = InventoryDatabase.build(
        Room.databaseBuilder(ctx, InventoryDatabase::class.java, NAME).openHelperFactory { c ->
            LaterOpened(c.name, { 0L }) {
                if (locked) throw IOException("the Keystore releases nothing while locked")
                opened++
                FrameworkSQLiteOpenHelperFactory().create(c)
            }.also { helper = it }
        }.allowMainThreadQueries(),
        autoCloseMs = AUTO_CLOSE_MS,
    )

    @After
    fun tearDown() {
        db.close()
        ctx.deleteDatabase(NAME)
    }

    private fun write(value: Int) = db.runInTransaction {
        db.openHelper.writableDatabase.execSQL("CREATE TABLE IF NOT EXISTS probe (v INTEGER)")
        db.openHelper.writableDatabase.execSQL("INSERT INTO probe VALUES ($value)")
    }

    private fun latest(): Int = db.openHelper.writableDatabase.query("SELECT max(v) FROM probe").use { it.moveToFirst(); it.getInt(0) }

    /**
     * Room waits its timeout in real time, then compares it with SystemClock, which Robolectric moves only when
     * told. So: let Room's own background work settle, use the database once more (the timer starts anew), move
     * the clock past the timeout, and wait for the timer.
     */
    private fun idle() {
        Thread.sleep(AUTO_CLOSE_MS * 4)
        db.openHelper.writableDatabase.query("SELECT 1").close()
        ShadowSystemClock.advanceBy(Duration.ofMillis(AUTO_CLOSE_MS * 4))
        Thread.sleep(AUTO_CLOSE_MS * 4)
    }

    @Test
    fun `locked and idle, the key is gone, unlocked it opens again`() {
        write(7)
        helper.dropWhenClosed()
        locked = true
        idle()
        assertFalse("locked and idle, the key is gone", helper.isOpen)
        locked = false
        assertEquals("unlocked, the data is there again", 7, latest())
        assertEquals(2, opened)
    }

    @Test
    fun `the running write is not cut off`() {
        write(1)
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
        helper.dropWhenClosed()
        idle()
        assertTrue("open while the write runs", helper.isOpen)
        release.countDown()
        writer.join()
        assertEquals("the running write is not cut off", null, failure)
        idle()
        assertFalse("afterwards the key goes", helper.isOpen)
        assertEquals(3, latest())
    }

    private companion object {
        const val NAME = "lock-close.db"
        const val AUTO_CLOSE_MS = 50L
    }
}
