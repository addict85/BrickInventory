package ch.brickinventoryapp.offline

import android.content.Context
import androidx.room.Room
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import ch.brickinventoryapp.model.json.BrickJson
import ch.brickinventoryapp.model.util.LockWipe
import ch.brickinventoryapp.offline.room.EncryptedInventoryFactory
import ch.brickinventoryapp.offline.room.InventoryDatabase
import ch.brickinventoryapp.offline.room.RoomOutbox
import ch.brickinventoryapp.offline.room.StockGate
import ch.brickinventoryapp.offline.room.StockLocked
import ch.brickinventoryapp.security.StoreKey
import ch.brickinventoryapp.security.TokenEncryption
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

/**
 * The device lock on the real SQLCipher stock: the app's factory and LockWipe, as OfflineModule wires
 * them. Whether the database still holds its key is read from the process's open files
 * (/proc/self/fd): a closed SQLCipher connection has no handle on the file left.
 *
 * Counter-checks (not measurable locally, no emulator; CI job device-tests), each alone:
 *   LaterOpened.lock() only marking, without shutDown when idle → red “locked and idle …”;
 *   lock() closing at once regardless of running work → red “the running transaction keeps the file open”;
 *   enter()/helper() without the locked check → red “locked, nothing opens …” (the read succeeds).
 */
@RunWith(AndroidJUnit4::class)
class StockLockOnTheDeviceTest {

    private val context: Context = InstrumentationRegistry.getInstrumentation().targetContext
    private val keyFile = File(context.noBackupFilesDir, "test-${UUID.randomUUID()}.schluessel")
    private val name = "test-${UUID.randomUUID()}.db"
    private val lockWipe = LockWipe()

    private object Unwrapped : TokenEncryption {
        override fun encrypt(plaintext: String) = plaintext
        override fun decrypt(saved: String) = saved
    }

    init { System.loadLibrary("sqlcipher") }

    /** A key that already exists: with a freshly created one, every reopening would discard the file. */
    private val store = StoreKey(keyFile, Unwrapped).fetch().fill(0).let { StoreKey(keyFile, Unwrapped) }

    // Room's own idle timeout lies far beyond the test: every close seen here is the lock's.
    private val db = InventoryDatabase.build(
        Room.databaseBuilder(context, InventoryDatabase::class.java, name)
            // The emulator stays unlocked; the simulated lock must not be lifted by asking the keyguard.
            .openHelperFactory(EncryptedInventoryFactory(context, store, lockWipe, deviceLocked = { true })),
        autoCloseMs = TimeUnit.MINUTES.toMillis(10),
    )

    @After fun tearDown() {
        lockWipe.restore()
        db.close()
        context.deleteDatabase(name)
        keyFile.delete()
    }

    /** Open handles of this process on the database file or its -wal/-shm/-journal. */
    private fun handles(): List<String> {
        val base = context.getDatabasePath(name).canonicalPath
        return File("/proc/self/fd").listFiles().orEmpty()
            .mapNotNull { runCatching { it.canonicalPath }.getOrNull() }
            .filter { it.startsWith(base) }
    }

    private fun enqueue(set: String) = runBlocking {
        RoomOutbox(db, StockGate(), BrickJson).enqueue("a", Editing.SetQuantity(set, 1), now = 1, key = "k-$set")
    }

    private fun queued() = runBlocking { RoomOutbox(db, StockGate(), BrickJson).all("a").map { (it.editing as Editing.SetQuantity).setNumber } }

    /** The close follows the last operation after a short grace (LaterOpened); Room's own timeout is ten minutes. */
    private fun handlesSoonGone(): List<String> {
        val until = System.nanoTime() + TimeUnit.SECONDS.toNanos(2)
        while (handles().isNotEmpty() && System.nanoTime() < until) Thread.sleep(20)
        return handles()
    }

    /** Room refreshes its invalidation tracker in the background after a write: a running read too. */
    private fun settle() = Thread.sleep(SETTLE_MS)

    @Test
    fun lockedAndIdleTheFileIsClosedAtOnceAndUnlockedTheDataIsIntact() {
        enqueue("10001-1")
        settle()
        assertTrue("the open stock holds its file", handles().isNotEmpty())
        lockWipe.wipe()
        assertEquals("locked and idle, no handle on the file is left", emptyList<String>(), handles())
        lockWipe.restore()
        assertEquals(listOf("10001-1"), queued())
    }

    @Test
    fun theRunningTransactionFinishesThenTheFileIsClosed() {
        enqueue("10001-1")
        settle()
        val inside = CountDownLatch(1)
        val release = CountDownLatch(1)
        var failure: Throwable? = null
        val writer = thread {
            runCatching {
                db.runInTransaction {
                    db.openHelper.writableDatabase.execSQL("UPDATE outbox SET attempts = attempts + 1")
                    inside.countDown()
                    release.await(10, TimeUnit.SECONDS)
                    db.openHelper.writableDatabase.execSQL("UPDATE outbox SET attempts = attempts + 1")
                }
            }.onFailure { failure = it }
        }
        assertTrue(inside.await(10, TimeUnit.SECONDS))
        lockWipe.wipe()
        assertTrue("the running transaction keeps the file open", handles().isNotEmpty())
        release.countDown()
        writer.join()
        assertNull("the running transaction is not cut off", failure)
        assertEquals("right after it, no handle on the file is left", emptyList<String>(), handlesSoonGone())
        lockWipe.restore()
        assertEquals("both steps of the transaction are stored", 2, runBlocking { RoomOutbox(db, StockGate(), BrickJson).all("a") }.single().attempts)
    }

    @Test
    fun lockedNothingOpensTheFileAgain() {
        enqueue("10001-1")
        settle()
        lockWipe.wipe()
        val read = runCatching { queued() }
        val causes = generateSequence(read.exceptionOrNull()) { it.cause }
        assertTrue("locked, nothing opens the file again: ${read.exceptionOrNull()}", causes.any { it is StockLocked })
        assertEquals(emptyList<String>(), handles())
        lockWipe.restore()
        assertEquals(listOf("10001-1"), queued())
    }

    private companion object {
        const val SETTLE_MS = 500L
    }
}
