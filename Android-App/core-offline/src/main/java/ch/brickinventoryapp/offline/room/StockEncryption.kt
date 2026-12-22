package ch.brickinventoryapp.offline.room

import android.app.KeyguardManager
import android.content.ContentValues
import android.content.Context
import android.database.Cursor
import android.database.CursorWrapper
import android.database.sqlite.SQLiteTransactionListener
import android.os.CancellationSignal
import androidx.sqlite.db.SupportSQLiteDatabase
import androidx.sqlite.db.SupportSQLiteOpenHelper
import androidx.sqlite.db.SupportSQLiteQuery
import androidx.sqlite.db.SupportSQLiteStatement
import ch.brickinventoryapp.model.util.LockWipe
import ch.brickinventoryapp.offline.LegacyNames
import ch.brickinventoryapp.security.StoreKey
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.retryWhen
import net.zetetic.database.sqlcipher.SQLiteDatabase
import net.zetetic.database.sqlcipher.SupportOpenHelperFactory
import java.io.File
import java.io.IOException
import java.util.concurrent.atomic.AtomicReference
import javax.inject.Inject
import javax.inject.Singleton

/**
 * The stock database (inventory, purchase prices, outbox) lies encrypted with SQLCipher; its key is derived
 * from the [StoreKey]. Preparation happens only on first opening, on Room's thread: keystore and the one-time
 * takeover of a plaintext legacy stock do not belong on the main thread.
 */
internal class EncryptedInventoryFactory(
    private val context: Context,
    private val store: StoreKey,
    private val lockWipe: LockWipe,
    private val gate: StockGate = StockGate(),
    private val deviceLocked: (() -> Boolean)? = null,
    /** Strict mode (StrictLock) or the app PIN: the store key waits for an authentication like for unlocking. */
    private val strictLocked: () -> Boolean = { false },
) : SupportSQLiteOpenHelper.Factory {
    override fun create(configuration: SupportSQLiteOpenHelper.Configuration): SupportSQLiteOpenHelper {
        val file = context.getDatabasePath(configuration.name ?: InventoryDatabase.NAME)
        val keyguard = context.getSystemService(KeyguardManager::class.java)
        val device = deviceLocked ?: { keyguard?.isDeviceLocked != false }
        val locked = { device() || strictLocked() }
        val helper = LaterOpened(configuration.name, { store.state }, gate, locked) {
            System.loadLibrary("sqlcipher")
            // Strict mode before the next authentication: "locked" like the device, so flows wait for the gate.
            val key = try {
                store.forTarget(PURPOSE)
            } catch (e: IOException) {
                throw if (strictLocked()) StockLocked(e) else e
            }
            val password = try {
                sqlcipherPassword(key)
            } finally {
                key.fill(0)
            }
            prepare(file, password, store.newCreated)
            SupportOpenHelperFactory(password).create(configuration)
        }
        // On sign-out (StoreKey.erneuere): nothing stays behind with the old key.
        store.beforeRenewal {
            helper.shutDown()
            deleteDatabase(file)
        }
        // An open SQLCipher database holds its key: locked, it closes as soon as no operation runs.
        lockWipe.register(helper::lock, helper::unlock)
        return helper
    }

    private companion object {
        const val PURPOSE = LegacyNames.STOCK_DATABASE
    }
}

/** Thrown instead of opening the stock while the device is locked; callers retry after unlocking. */
internal class StockLocked(cause: Throwable? = null) :
    IOException("the stock database stays closed while the device is locked", cause)

/** Whether the stock may open: false from the device lock until unlocking. */
@Singleton
internal class StockGate @Inject constructor() {
    internal val open = MutableStateFlow(true)
}

/**
 * A Room flow opens the database when collected and again when Room refreshes it; locked, that throws
 * [StockLocked]. Long-lived collectors (outbox notices, the screens) would end with it, unhandled in their
 * scope; instead the flow waits for unlocking and starts over, so it shows the current rows again.
 */
internal fun <T> Flow<T>.acrossDeviceLock(gate: StockGate): Flow<T> = retryWhen { cause, _ ->
    val locked = generateSequence(cause) { it.cause }.any { it is StockLocked }
    if (locked) gate.open.first { it }
    locked
}

/**
 * Passes on to the actual helper, which exists only at first access. After
 * a new store key ([state]) it is rebuilt, empty and with the new one.
 *
 * Every operation on the database runs counted through [StockLock], which closes the helper and its
 * key on [lock] once none runs.
 */
internal class LaterOpened(
    override val databaseName: String?,
    private val state: () -> Long,
    private val gate: StockGate = StockGate(),
    private val deviceLocked: () -> Boolean = { true },
    private val generate: () -> SupportSQLiteOpenHelper,
) : SupportSQLiteOpenHelper {
    @Volatile private var wal: Boolean? = null
    private val inner = AtomicReference<Pair<Long, SupportSQLiteOpenHelper>?>(null)
    private val stock = StockLock(deviceLocked, { isOpen }, gate, ::shutDown)

    /** Whether a helper (and with it the derived key) is held right now. */
    val isOpen: Boolean get() = inner.get() != null

    private fun helper(): SupportSQLiteOpenHelper {
        inner.get()?.takeIf { it.first == state() }?.let { return it.second }
        synchronized(this) {
            inner.get()?.takeIf { it.first == state() }?.let { return it.second }
            if (!stock.mayOpen()) throw StockLocked()
            val before = state()
            val newValue = try {
                generate()
            } catch (e: StockLocked) {
                stock.lock()
                throw e
            }.also { h -> wal?.let(h::setWriteAheadLoggingEnabled) }
            inner.getAndSet(before to newValue)?.second?.close()
            return newValue
        }
    }

    /** Without its own lock: the call comes under the store key's lock. */
    fun shutDown() {
        inner.getAndSet(null)?.second?.close()
    }

    /** Device locked: close now if idle, otherwise when the last running operation ends. */
    fun lock() = stock.lock()

    fun unlock() = stock.unlock()

    private fun enter() = stock.enter()

    private fun leave() = stock.leave()

    /** For a count that outlives the call (transaction, cursor, statement): only a failed start gives it back. */
    private inline fun <T> leaveOnFailure(start: () -> T): T {
        var started = false
        try {
            return start().also { started = true }
        } finally {
            if (!started) leave()
        }
    }

    private inline fun <T> counted(work: () -> T): T {
        enter()
        try {
            return work()
        } finally {
            leave()
        }
    }

    override fun setWriteAheadLoggingEnabled(enabled: Boolean) {
        wal = enabled
    }

    override val writableDatabase: SupportSQLiteDatabase get() = ClosingHook(helper().writableDatabase)
    override val readableDatabase: SupportSQLiteDatabase get() = ClosingHook(helper().readableDatabase)
    override fun close() = shutDown()

    /** Every call that touches the file runs counted; a transaction counts from begin to end. */
    private inner class ClosingHook(private val db: SupportSQLiteDatabase) : SupportSQLiteDatabase by db {
        override fun close() {
            if (db.isOpen) db.close()
            stock.roomClosed()
        }

        private inline fun begin(start: () -> Unit) {
            enter()
            leaveOnFailure(start)
        }

        override fun beginTransaction() = begin { db.beginTransaction() }
        override fun beginTransactionNonExclusive() = begin { db.beginTransactionNonExclusive() }
        override fun beginTransactionReadOnly() = begin { db.beginTransactionReadOnly() }
        override fun beginTransactionWithListener(transactionListener: SQLiteTransactionListener) =
            begin { db.beginTransactionWithListener(transactionListener) }
        override fun beginTransactionWithListenerNonExclusive(transactionListener: SQLiteTransactionListener) =
            begin { db.beginTransactionWithListenerNonExclusive(transactionListener) }
        override fun beginTransactionWithListenerReadOnly(transactionListener: SQLiteTransactionListener) =
            begin { db.beginTransactionWithListenerReadOnly(transactionListener) }

        override fun endTransaction() {
            try {
                db.endTransaction()
            } finally {
                leave()
            }
        }

        // A cursor reads on until it is closed.
        private inline fun opened(query: () -> Cursor): Cursor {
            enter()
            return CountedCursor(leaveOnFailure(query))
        }

        override fun query(query: String): Cursor = opened { db.query(query) }
        override fun query(query: String, bindArgs: Array<out Any?>): Cursor = opened { db.query(query, bindArgs) }
        override fun query(query: SupportSQLiteQuery): Cursor = opened { db.query(query) }
        override fun query(query: SupportSQLiteQuery, cancellationSignal: CancellationSignal?): Cursor =
            opened { db.query(query, cancellationSignal) }

        override fun execSQL(sql: String) = counted { db.execSQL(sql) }
        override fun execSQL(sql: String, bindArgs: Array<out Any?>) = counted { db.execSQL(sql, bindArgs) }
        override fun insert(table: String, conflictAlgorithm: Int, values: ContentValues): Long =
            counted { db.insert(table, conflictAlgorithm, values) }
        override fun update(
            table: String,
            conflictAlgorithm: Int,
            values: ContentValues,
            whereClause: String?,
            whereArgs: Array<out Any?>?
        ): Int =
            counted { db.update(table, conflictAlgorithm, values, whereClause, whereArgs) }
        override fun delete(table: String, whereClause: String?, whereArgs: Array<out Any?>?): Int =
            counted { db.delete(table, whereClause, whereArgs) }
        override var version: Int
            get() = counted { db.version }
            set(value) = counted { db.version = value }

        /** Room compiles, binds and executes in one go without closing: the first execution ends the count. */
        override fun compileStatement(sql: String): SupportSQLiteStatement {
            enter()
            return CountedStatement(leaveOnFailure { db.compileStatement(sql) })
        }
    }

    private inner class CountedCursor(cursor: Cursor) : CursorWrapper(cursor) {
        private var counted = true

        override fun close() {
            try {
                super.close()
            } finally {
                if (counted) {
                    counted = false
                    leave()
                }
            }
        }
    }

    private inner class CountedStatement(private val statement: SupportSQLiteStatement) : SupportSQLiteStatement by statement {
        private var compiled = true

        /** The count taken at compiling, or a new one for a later execution. */
        private fun <T> executed(work: () -> T): T {
            if (compiled) compiled = false else enter()
            try {
                return work()
            } finally {
                leave()
            }
        }

        override fun execute() = executed { statement.execute() }
        override fun executeUpdateDelete() = executed { statement.executeUpdateDelete() }
        override fun executeInsert() = executed { statement.executeInsert() }
        override fun simpleQueryForLong() = executed { statement.simpleQueryForLong() }
        override fun simpleQueryForString() = executed { statement.simpleQueryForString() }

        override fun close() {
            statement.close()
            if (compiled) {
                compiled = false
                leave()
            }
        }
    }
}

/**
 * SQLCipher takes x'…' as a ready key, without the slow derivation from a password. Built byte by byte: a String
 * of the key could never be wiped and would stay in the heap until the collector reuses it.
 */
internal fun sqlcipherPassword(key: ByteArray): ByteArray {
    val out = ByteArray(key.size * 2 + 3)
    out[0] = 'x'.code.toByte()
    out[1] = '\''.code.toByte()
    key.forEachIndexed { i, b ->
        out[2 + 2 * i] = HEX[(b.toInt() shr 4) and 0xf]
        out[3 + 2 * i] = HEX[b.toInt() and 0xf]
    }
    out[out.size - 1] = '\''.code.toByte()
    return out
}

private val HEX = "0123456789abcdef".toByteArray(Charsets.US_ASCII)

/** Is there an unencrypted SQLite file here? Encrypted, it starts with randomness. */
internal fun isPlaintextDatabase(file: File): Boolean {
    if (!file.isFile || file.length() < HEADER.size) return false
    val begin = ByteArray(HEADER.size)
    file.inputStream().use { if (it.read(begin) != HEADER.size) return false }
    return begin.contentEquals(HEADER)
}

private val HEADER = "SQLite format 3\u0000".toByteArray(Charsets.US_ASCII)

/**
 * Take over a plaintext legacy stock once (sqlcipher_export). Encrypted with a
 * lost key it can no longer be read: then the store starts empty, the
 * server has the stock; only changes not yet sent are lost.
 */
private fun prepare(file: File, password: ByteArray, keyNew: Boolean) {
    when {
        !file.isFile -> Unit
        isPlaintextDatabase(file) -> encryptPlaintext(file, password)
        keyNew -> deleteDatabase(file)
    }
}

private fun encryptPlaintext(file: File, password: ByteArray) {
    val target = File(file.parentFile, file.name + LegacyNames.EXPORT_SUFFIX)
    deleteDatabase(target)
    val old = SQLiteDatabase.openDatabase(file.path, "", null, SQLiteDatabase.OPEN_READWRITE, null, null)
    try {
        val version = old.version
        // Path and key as bound values: the key stays the wipeable byte array, never a String in the SQL text.
        old.execSQL("ATTACH DATABASE ? AS encrypted KEY ?", arrayOf<Any>(target.path, password))
        old.rawExecSQL("SELECT sqlcipher_export('encrypted')")
        old.rawExecSQL("PRAGMA encrypted.user_version = $version")
        old.rawExecSQL("DETACH DATABASE encrypted")
    } finally {
        old.close()
    }
    deleteDatabase(file)
    if (!target.renameTo(file)) throw IOException("Encrypted database not moved into place")
}

private fun deleteDatabase(file: File) {
    for (extension in listOf("", "-wal", "-shm", "-journal")) File(file.path + extension).delete()
}
