package ch.brickinventoryapp.offline

import android.content.Context
import androidx.room.Room
import androidx.room.testing.MigrationTestHelper
import androidx.sqlite.db.SupportSQLiteDatabase
import androidx.sqlite.db.SupportSQLiteOpenHelper
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import ch.brickinventoryapp.model.json.BrickJson
import ch.brickinventoryapp.model.local.StockKind
import ch.brickinventoryapp.model.util.LockWipe
import ch.brickinventoryapp.offline.room.EncryptedInventoryFactory
import ch.brickinventoryapp.offline.room.InventoryDatabase
import ch.brickinventoryapp.offline.room.RoomInventory
import ch.brickinventoryapp.offline.room.RoomOutbox
import ch.brickinventoryapp.offline.room.StockGate
import ch.brickinventoryapp.offline.room.isPlaintextDatabase
import ch.brickinventoryapp.offline.room.sqlcipherPassword
import ch.brickinventoryapp.security.StoreKey
import ch.brickinventoryapp.security.TokenEncryption
import kotlinx.coroutines.runBlocking
import net.zetetic.database.sqlcipher.SQLiteDatabase
import net.zetetic.database.sqlcipher.SupportOpenHelperFactory
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.util.UUID

/**
 * The stock on a real Android: SQLCipher encrypts the file the app writes, and every checked-in
 * schema version migrates on that encrypted file without losing an outbox item. Robolectric runs
 * Room on the host's plain SQLite, so StockMigrationTest never sees the cipher.
 *
 * Counter-checks (not measurable locally, no emulator; CI job device-tests):
 *   EncryptedInventoryFactory with FrameworkSQLiteOpenHelperFactory instead of SQLCipher →
 *     red “the file on disk is encrypted”;
 *   KINDS_RENAMED_IN_4 left out of MIGRATION_3_4 → red “every version migrates …” (kind TEILE stays);
 *   the pair "versuche" to "attempts" left out → red, the same test (Room's schema validation).
 */
@RunWith(AndroidJUnit4::class)
class EncryptedStockOnTheDeviceTest {

    private val context: Context = InstrumentationRegistry.getInstrumentation().targetContext
    private val keyFile = File(context.noBackupFilesDir, "test-${UUID.randomUUID()}.schluessel")
    private val name = "test-${UUID.randomUUID()}.db"

    /** The vault's wrapping is the Keystore's job (core-security); here only the database is under test. */
    private object Unwrapped : TokenEncryption {
        override fun encrypt(plaintext: String) = plaintext
        override fun decrypt(saved: String) = saved
    }

    /** A key that already exists: a freshly created one makes the factory discard an unreadable file. */
    private fun storedKey(): StoreKey {
        StoreKey(keyFile, Unwrapped).fetch().fill(0)
        return StoreKey(keyFile, Unwrapped)
    }

    init { System.loadLibrary("sqlcipher") }

    private val store = storedKey()

    // The factory derives the database key under this purpose; a guessed other one would open nothing.
    private val password = sqlcipherPassword(store.forTarget("bestand.db"))

    /** A fresh copy per open: the helper opens the same file several times. */
    private val cipher = object : SupportSQLiteOpenHelper.Factory {
        override fun create(configuration: SupportSQLiteOpenHelper.Configuration): SupportSQLiteOpenHelper =
            SupportOpenHelperFactory(password.copyOf()).create(configuration)
    }

    @get:Rule
    val helper = MigrationTestHelper(InstrumentationRegistry.getInstrumentation(), InventoryDatabase::class.java, emptyList(), cipher)

    @After fun tearDown() {
        context.deleteDatabase(name)
        keyFile.delete()
    }

    private fun appDatabase(): InventoryDatabase =
        InventoryDatabase.build(
            Room.databaseBuilder(context, InventoryDatabase::class.java, name)
                .openHelperFactory(EncryptedInventoryFactory(context, store, LockWipe())),
        )

    @Test
    fun theFileOnDiskIsEncryptedAndOpensOnlyWithItsKey() = runBlocking {
        val db = appDatabase()
        try {
            RoomOutbox(db, StockGate(), BrickJson).enqueue("a", Editing.SetQuantity("10001-1", 1), now = 1, key = "k-1")
            db.openHelper.writableDatabase.query("PRAGMA wal_checkpoint(FULL)").use { it.moveToFirst() }
        } finally {
            db.close()
        }
        val file = context.getDatabasePath(name)
        assertTrue("no database written", file.isFile && file.length() > 0)
        assertFalse("the file on disk is encrypted", isPlaintextDatabase(file))
        assertFalse("the outbox item stands readable in the file", String(file.readBytes(), Charsets.ISO_8859_1).contains("10001-1"))
        // SQLCipher reports a wrong key as „file is not a database“.
        val foreign = runCatching {
            SQLiteDatabase.openDatabase(file.path, sqlcipherPassword(ByteArray(32)), null, SQLiteDatabase.OPEN_READONLY, null, null)
                .use { it.rawQuery("SELECT count(*) FROM outbox", null).use { c -> c.moveToFirst() } }
        }
        assertTrue("a foreign key opened the stock", foreign.isFailure)
        val again = appDatabase()
        try {
            assertEquals(listOf(Editing.SetQuantity("10001-1", 1)), RoomOutbox(again, StockGate(), BrickJson).all("a").map { it.editing })
        } finally {
            again.close()
        }
    }

    @Test
    fun everyVersionMigratesOnTheEncryptedFileAndTheAppOpensIt() {
        // @Database is not kept at runtime; the exported schemas (test assets) name every version.
        val newest = InstrumentationRegistry.getInstrumentation().context.assets
            .list(InventoryDatabase::class.java.name).orEmpty().mapNotNull { it.removeSuffix(".json").toIntOrNull() }.max()
        for (version in 1 until newest) {
            context.deleteDatabase(name)
            helper.createDatabase(name, version).use { old -> fill(old, version) }
            helper.runMigrationsAndValidate(name, newest, true, *InventoryDatabase.MIGRATIONS).close()
            val db = appDatabase()
            try {
                val items = runBlocking { RoomOutbox(db, StockGate(), BrickJson).all("a") }
                assertEquals("version $version: the outbox is complete and in order",
                    listOf(Editing.SetQuantity("10001-1", 1), Editing.SetQuantity("10002-1", 2)), items.map { it.editing })
                assertEquals("version $version: every item has a key of its own", 2, items.map { it.key }.toSet().size)
                val stock = runBlocking { RoomInventory(db, StockGate()).filter("a", StockKind.SETS, FilterColumns(storageLocation = "Kiste 2")) }
                assertEquals("version $version: the list and its filter columns survive", listOf("10002-1"), stock.list.map { it.key })
            } finally {
                db.close()
            }
            assertFalse("version $version: the migrated file is still encrypted", isPlaintextDatabase(context.getDatabasePath(name)))
        }
    }

    /** Rows as the app of [version] wrote them; the names are that version's, not today's (English from 4). */
    private fun fill(db: SupportSQLiteDatabase, version: Int) {
        val (outbox, stock) = if (version >= 4) "outbox" to "stock" else "ausgang" to "bestand"
        for (n in 1..2) {
            val item = """{"type":"set_menge","setNumber":"1000$n-1","schritt":$n}"""
            when {
                version >= 4 -> db.execSQL("INSERT INTO $outbox (`area`, `editing`, `created`, `attempts`, `key`) VALUES ('a', ?, $n, 0, ?)",
                    arrayOf<Any>(item, UUID.randomUUID().toString()))
                version >= 2 -> db.execSQL("INSERT INTO $outbox (bereich, bearbeitung, erstellt, versuche, schluessel) VALUES ('a', ?, $n, 0, ?)",
                    arrayOf<Any>(item, UUID.randomUUID().toString()))
                else -> db.execSQL("INSERT INTO $outbox (bereich, bearbeitung, erstellt, versuche) VALUES ('a', ?, $n, 0)", arrayOf<Any>(item))
            }
        }
        val set = """{"set_number":"10002-1","name":"Polizeiwache","theme":"City","storage":"Kiste 2","conditions":[]}"""
        when {
            version >= 4 -> db.execSQL("INSERT INTO $stock (`area`, `kind`, `key`, `position`, `content`, `searchText`, `theme`, `storageLocation`) " +
                "VALUES ('a', 'SETS', '10002-1', 0, ?, '10002-1 polizeiwache', 'City', 'Kiste 2')", arrayOf<Any>(set))
            version >= 3 -> db.execSQL("INSERT INTO $stock (bereich, art, schluessel, position, inhalt, suchtext, thema, lagerort) " +
                "VALUES ('a', 'SETS', '10002-1', 0, ?, '10002-1 polizeiwache', 'City', 'Kiste 2')", arrayOf<Any>(set))
            else -> db.execSQL("INSERT INTO $stock (bereich, art, schluessel, position, inhalt) VALUES ('a', 'SETS', '10002-1', 0, ?)", arrayOf<Any>(set))
        }
    }
}
