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
import java.util.concurrent.TimeUnit

/**
 * The stock was locked at screen-off, and ACTION_USER_PRESENT has not arrived: a cached process gets it late.
 * Once the device itself is unlocked, the next access opens the stock instead of throwing StockLocked, which ended
 * the app on its first open after the lock (crash report 12.12.2026, beginTransactionNonExclusive).
 *
 * Counter-check (seen red 12.12.2026): stillLocked() returning only `locked`, without asking deviceLocked()
 * → red “unlocked device, no broadcast: the write goes through” (StockLocked).
 */
@RunWith(RobolectricTestRunner::class)
class StockUnlockWithoutBroadcastTest {

    private val ctx = ApplicationProvider.getApplicationContext<Context>()
    private val gate = StockGate()

    @Volatile private var deviceLocked = true
    private lateinit var helper: LaterOpened

    @OptIn(ExperimentalRoomApi::class)
    private val db = InventoryDatabase.build(
        Room.databaseBuilder(ctx, InventoryDatabase::class.java, NAME).openHelperFactory { c ->
            LaterOpened(c.name, { 0L }, gate, { deviceLocked }) { FrameworkSQLiteOpenHelperFactory().create(c) }
                .also { helper = it }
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

    @Test
    fun `the device's own unlock opens the stock without the broadcast`() {
        write(1)
        // Room refreshes its invalidation tracker behind the commit; locked during that read, the file stays open.
        Thread.sleep(SETTLE_MS)
        helper.lock()
        assertFalse("locked and idle, the stock is closed", helper.isOpen)
        val refused = runCatching { write(2) }.exceptionOrNull()
        assertTrue(
            "device still locked: the stock stays closed",
            generateSequence(refused) { it.cause }.any { it is StockLocked },
        )

        deviceLocked = false
        val failure = runCatching { write(3) }.exceptionOrNull()
        assertEquals("unlocked device, no broadcast: the write goes through", null, failure)
        assertTrue("the gate opens with it", gate.open.value)
    }

    private companion object {
        const val NAME = "stock-unlock-test.db"
        const val SETTLE_MS = 300L
    }
}
