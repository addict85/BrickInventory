package ch.brickinventoryapp.offline

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.model.domain.EntryValues
import ch.brickinventoryapp.model.json.BrickJson
import ch.brickinventoryapp.model.local.StockKind
import ch.brickinventoryapp.offline.room.InventoryDatabase
import ch.brickinventoryapp.offline.room.RoomInventory
import ch.brickinventoryapp.offline.room.RoomOutbox
import ch.brickinventoryapp.offline.room.StockGate
import ch.brickinventoryapp.offline.room.searchGrams
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.io.File
import java.util.UUID

/**
 * The checked-in Room schema (core-offline/schemas) matches the database, and every
 * earlier version becomes the newest with the migrations without the outbox
 * losing anything. An older database is built from its checked-in
 * schema — like MigrationTestHelper, without room-testing as a further
 * dependency. Runs only in CI (Room needs Android).
 *
 * Counter-checks, measured red as patches: stock-migration-removed, stock-migration-column-wrong
 * (key column INTEGER), stock-migration-without-key (1 → 2 assigns no keys),
 * stock-migration-without-filter-columns (2 → 3 does not fill the filter columns), each red
 * “every earlier version becomes the newest …”. ColumnsVersion2Test checks how 2 → 3 reads JSON.
 * Counter-checks for 3 → 4 (Robolectric, local): the loop over KINDS_RENAMED_IN_4 left out →
 * red „version 3 becomes 4 …“ (the row keeps kind TEILE); the pair "versuche" to "attempts"
 * left out → both tests red („Migration didn't properly handle: outbox“).
 * Counter-checks for 4 → 5 (Robolectric, local): MIGRATION_4_5 left out of MIGRATIONS → every test that
 * migrates to version 5 red (Room finds no path from 4 to 5); its index left out → the same three red (Room's
 * schema check after the migration).
 * Counter-checks for 5 → 6 (Robolectric, local): the Kotlin backfill of `shape` left out → red „version 5 becomes 6 …“
 * (the row with fassung 2 keeps null); the LIKE update left out → red there too (plain rows keep null); the kind
 * of a new item not written → red at „a new item counts only for its own list“.
 * Counter-checks for 6 → 7 (not measured): the backfill of stock_grams left out → red „version 6 becomes
 * 7 …“ (the stored part is not found by „001“); GRAMS_TABLE_7 with another column order → red there too (Room's check).
 * Counter-checks for 7 → 8 (not measured): MIGRATION_7_8 left out of MIGRATIONS → red „version 7 becomes
 * 8 …“ (no path from 7 to 8); its table without the primary key → red there too (Room's schema check). The
 * version-7 sample without its stock_grams row → red at „every earlier version …“ (POLIZEI finds nothing, 20.12.2026).
 * Counter-checks for 8 → 9 (seen red in „version 8 becomes 9 …“):
 *   A  the index not refilled (nothing found by „001“)
 *   B  refilled with docids of their own (two entries after the row's new text)
 * A change to the schema of the newest version is no use as a counter-check: Room
 * rewrites it when compiling.
 */
@RunWith(RobolectricTestRunner::class)
class StockMigrationTest {

    private val context: Context = ApplicationProvider.getApplicationContext()
    private val folder = File("schemas/${InventoryDatabase::class.java.name}")

    private fun schema(version: Int): JsonObject =
        Json.parseToJsonElement(File(folder, "$version.json").readText()).jsonObject["database"]!!.jsonObject

    private fun versions(): List<Int> =
        folder.listFiles().orEmpty().mapNotNull { it.name.removeSuffix(".json").toIntOrNull() }.sorted()

    /** An empty database exactly by the checked-in schema of version [version]. */
    private fun afterSchema(db: SQLiteDatabase, version: Int) {
        val s = schema(version)
        for (e in s["entities"]!!.jsonArray.map { it.jsonObject }) {
            val t = e["tableName"]!!.jsonPrimitive.content
            db.execSQL(e["createSql"]!!.jsonPrimitive.content.replace("\${TABLE_NAME}", t))
            for (i in e["indices"]?.jsonArray.orEmpty())
                db.execSQL(i.jsonObject["createSql"]!!.jsonPrimitive.content.replace("\${TABLE_NAME}", t))
        }
        for (q in s["setupQueries"]!!.jsonArray) db.execSQL(q.jsonPrimitive.content)
        db.version = version
    }

    @Test
    fun `every earlier version becomes the newest without loss, every item has its own key, every row its filters`() {
        val earlier = versions().dropLast(1)
        assertTrue("at least version 1 must be checked in", 1 in earlier)
        for (v in earlier) {
            val name = "migration-$v.db"
            context.deleteDatabase(name)
            SQLiteDatabase.openOrCreateDatabase(context.getDatabasePath(name).apply { parentFile?.mkdirs() }, null).use { old ->
                afterSchema(old, v)
                // From version 2 on every item already carries its key (migration 1→2 or when writing).
                for (n in 1..2) {
                    // The way every previous version of the app wrote an item (outbox form version 1).
                    val b = """{"type":"set_menge","setNumber":"1000$n-1","schritt":$n}"""
                    if (v >= 4) {
                        old.execSQL(
                            "INSERT INTO outbox (area, editing, created, attempts, `key`) VALUES ('a', ?, $n, 0, ?)",
                            arrayOf(b, UUID.randomUUID().toString())
                        )
                    } else if (v >= 2) {
                        old.execSQL(
                            "INSERT INTO ausgang (bereich, bearbeitung, erstellt, versuche, schluessel) VALUES ('a', ?, $n, 0, ?)",
                            arrayOf(b, UUID.randomUUID().toString())
                        )
                    } else {
                        old.execSQL("INSERT INTO ausgang (bereich, bearbeitung, erstellt, versuche) VALUES ('a', ?, $n, 0)", arrayOf(b))
                    }
                }
                // Fixed sample of version 2 instead of SetItem: the migration must not hang on today's model.
                val set = """{"set_number":"10002-1","name":"Polizeiwache","theme":"City","storage":"Kiste 2","conditions":[]}"""
                if (v >= 4) {
                    old.execSQL(
                        "INSERT INTO stock (area, kind, `key`, position, content, searchText, theme, storageLocation) " +
                            "VALUES ('a', 'SETS', '10002-1', 0, ?, '10002-1 polizeiwache', 'City', 'Kiste 2')",
                        arrayOf(set)
                    )
                    // From version 7 on the app writes the index pieces with the row; a database of 7 holds them.
                    if (v >= 7) {
                        old.execSQL(
                            "INSERT INTO stock_grams (area, kind, `key`, grams) VALUES ('a', 'SETS', '10002-1', ?)",
                            arrayOf(searchGrams("10002-1 polizeiwache"))
                        )
                    }
                } else if (v >= 3) {
                    old.execSQL(
                        "INSERT INTO bestand (bereich, art, schluessel, position, inhalt, suchtext, thema, lagerort) " +
                            "VALUES ('a', 'SETS', '10002-1', 0, ?, '10002-1 polizeiwache', 'City', 'Kiste 2')",
                        arrayOf(set)
                    )
                } else {
                    old.execSQL(
                        "INSERT INTO bestand (bereich, art, schluessel, position, inhalt) VALUES ('a', 'SETS', '10002-1', 0, ?)",
                        arrayOf(set)
                    )
                }
                // Only 2 → 3 drops an unreadable row; version 3 never wrote one.
                if (v < 3) {
                    old.execSQL(
                        "INSERT INTO bestand (bereich, art, schluessel, position, inhalt) VALUES ('a', 'SETS', 'kaputt', 1, '{}')"
                    )
                }
            }
            val room = Room.databaseBuilder(context, InventoryDatabase::class.java, name)
                .addMigrations(*InventoryDatabase.MIGRATIONS).allowMainThreadQueries().build()
            try {
                val item = runBlocking { RoomOutbox(room, StockGate(), BrickJson).all("a") }
                assertEquals(
                    "version $v: the outbox is complete and in order",
                    listOf(Editing.SetQuantity("10001-1", 1), Editing.SetQuantity("10002-1", 2)),
                    item.map { it.editing }
                )
                assertTrue("version $v: every item has a key", item.all { it.key.length == 36 })
                assertEquals("version $v: every item has a key of its own", 2, item.map { it.key }.toSet().size)
                val stock = RoomInventory(room, StockGate())
                assertEquals(
                    "version $v: the readable list stays, the unreadable row goes",
                    listOf("10002-1"),
                    runBlocking { stock.read("a", StockKind.SETS) }.list.map { it.key }
                )
                for (f in listOf(
                    FilterColumns(theme = "City"),
                    FilterColumns(storageLocation = "Kiste 2"),
                    FilterColumns(searchText = "POLIZEI")
                ))
                    assertEquals(
                        "version $v: the filter columns are filled from the JSON ($f)",
                        listOf("10002-1"),
                        runBlocking { stock.filter("a", StockKind.SETS, f) }.list.map { it.key }
                    )
            } finally {
                room.close()
                context.deleteDatabase(name)
            }
        }
    }

    @Test
    fun `version 3 becomes 4 with every column, list kind, state and outbox item of its rows`() {
        val name = "migration-3-4.db"
        context.deleteDatabase(name)
        SQLiteDatabase.openOrCreateDatabase(context.getDatabasePath(name).apply { parentFile?.mkdirs() }, null).use { old ->
            afterSchema(old, 3)
            old.execSQL(
                "INSERT INTO bestand (bereich, art, schluessel, position, inhalt, suchtext, thema, lagerort, farbe, kategorie, " +
                    "ersatzteil, zustand) VALUES ('a', 'TEILE', '3001/5', 7, ?, '3001 brick 2 x 4', NULL, 'Kiste 1', 'Red', 'Bricks', 1, 'U')",
                arrayOf(PART)
            )
            old.execSQL("INSERT INTO bestand_stand (bereich, art, stand) VALUES ('a', 'TEILE', 1700000000000)")
            old.execSQL(
                "INSERT INTO ausgang (id, bereich, bearbeitung, erstellt, versuche, schluessel) VALUES (5, 'a', ?, 42, 2, 'k-5')",
                arrayOf(EDIT)
            )
        }
        val room = Room.databaseBuilder(context, InventoryDatabase::class.java, name)
            .addMigrations(*InventoryDatabase.MIGRATIONS).allowMainThreadQueries().build()
        try {
            val db = room.openHelper.writableDatabase
            fun row(sql: String) = db.query(sql).use { c ->
                assertTrue("no row for $sql", c.moveToFirst())
                (0 until c.columnCount).map { c.getString(it) }
            }
            assertEquals(
                listOf("a", "PARTS", "3001/5", "7", PART, "3001 brick 2 x 4", null, "Kiste 1", "Red", "Bricks", "1", "U"),
                row(
                    "SELECT area, kind, `key`, position, content, searchText, theme, storageLocation, color, category, sparePart, " +
                        "condition FROM stock"
                )
            )
            assertEquals(listOf("a", "PARTS", "1700000000000"), row("SELECT area, kind, state FROM stock_state"))
            assertEquals(listOf("5", "a", EDIT, "42", "2", "k-5"), row("SELECT id, area, editing, created, attempts, `key` FROM outbox"))
            val parts = runBlocking { RoomInventory(room, StockGate()).read("a", StockKind.PARTS) }
            assertEquals("the list is readable under its new kind", listOf("3001/5"), parts.list.map { it.key })
            assertEquals(1700000000000, parts.state)
        } finally {
            room.close()
            context.deleteDatabase(name)
        }
    }

    @Test
    fun `version 4 becomes 5 with its outbox, and the new table holds an edit the server did not take over`() {
        val name = "migration-4-5.db"
        context.deleteDatabase(name)
        SQLiteDatabase.openOrCreateDatabase(context.getDatabasePath(name).apply { parentFile?.mkdirs() }, null).use { old ->
            afterSchema(old, 4)
            old.execSQL(
                "INSERT INTO outbox (id, area, editing, created, attempts, `key`) VALUES (5, 'a', ?, 42, 2, 'k-5')",
                arrayOf(EDIT)
            )
        }
        val room = Room.databaseBuilder(context, InventoryDatabase::class.java, name)
            .addMigrations(*InventoryDatabase.MIGRATIONS).allowMainThreadQueries().build()
        try {
            val outbox = RoomOutbox(room, StockGate(), BrickJson)
            val item = runBlocking { outbox.all("a") }.single()
            assertEquals(listOf(5L, 42L, 2L), listOf(item.id, item.created, item.attempts.toLong()))
            assertEquals("k-5", item.key)
            val held = HeldItem(
                0,
                Editing.DeletePart("3001", 5, null, "7"),
                42,
                conflict = true,
                server = EntryValues(quantity = 3, version = "9")
            )
            runBlocking { outbox.hold("a", held) }
            val back = runBlocking { outbox.held("a").first() }.single()
            assertEquals(held.copy(id = back.id), back)
            assertEquals(back, runBlocking { outbox.release("a", back.id) })
            assertEquals(emptyList<HeldItem>(), runBlocking { outbox.held("a").first() })
        } finally {
            room.close()
            context.deleteDatabase(name)
        }
    }

    @Test
    fun `version 5 becomes 6, every row knows its stored form and an old outbox item counts for every list`() {
        val name = "migration-5-6.db"
        context.deleteDatabase(name)
        SQLiteDatabase.openOrCreateDatabase(context.getDatabasePath(name).apply { parentFile?.mkdirs() }, null).use { old ->
            afterSchema(old, 5)
            val rows = listOf("plain" to PART, "second" to """{"fassung":2,"period":"week"}""", "broken" to """{"fassung":"zwei"}""")
            for ((key, content) in rows)
                old.execSQL(
                    "INSERT INTO stock (area, kind, `key`, position, content) VALUES ('a', 'VALUE_HISTORY', ?, 0, ?)",
                    arrayOf(key, content)
                )
            old.execSQL("INSERT INTO outbox (id, area, editing, created, attempts, `key`) VALUES (5, 'a', ?, 42, 0, 'k-5')", arrayOf(EDIT))
        }
        val room = Room.databaseBuilder(context, InventoryDatabase::class.java, name)
            .addMigrations(*InventoryDatabase.MIGRATIONS).allowMainThreadQueries().build()
        try {
            val rows = runBlocking { RoomInventory(room, StockGate()).read("a", StockKind.VALUE_HISTORY) }.list
            assertEquals(mapOf("plain" to 1, "second" to 2, "broken" to null), rows.associate { it.key to it.shape })
            val outbox = RoomOutbox(room, StockGate(), BrickJson)
            assertEquals("an item from before counts for any list", 1, runBlocking { outbox.countOf("a", StockKind.PARTS) })
            runBlocking { outbox.enqueue("a", Editing.DeletePart("3001", 5, null, "7"), 43, "k-6") }
            assertEquals("a new item counts only for its own list", 1, runBlocking { outbox.countOf("a", StockKind.SETS) })
            assertEquals(2, runBlocking { outbox.countOf("a", StockKind.MANUAL_PARTS) })
        } finally {
            room.close()
            context.deleteDatabase(name)
        }
    }

    @Test
    fun `version 6 becomes 7, a stored row is found inside a word before the next sync`() {
        val name = "migration-6-7.db"
        context.deleteDatabase(name)
        SQLiteDatabase.openOrCreateDatabase(context.getDatabasePath(name).apply { parentFile?.mkdirs() }, null).use { old ->
            afterSchema(old, 6)
            old.execSQL(
                "INSERT INTO stock (area, kind, `key`, position, content, searchText, shape) VALUES ('a', 'PARTS', 'p', 0, ?, ?, 1)",
                arrayOf(PART, "3001pr0001\nbrick 2 x 4")
            )
        }
        val room = Room.databaseBuilder(context, InventoryDatabase::class.java, name)
            .addMigrations(*InventoryDatabase.MIGRATIONS).allowMainThreadQueries().build()
        try {
            val stock = RoomInventory(room, StockGate())
            val hit = runBlocking { stock.filter("a", StockKind.PARTS, FilterColumns(searchText = "001")) }.list
            assertEquals(listOf("p"), hit.map { it.key })
            val none = runBlocking { stock.filter("a", StockKind.PARTS, FilterColumns(searchText = "0019")) }.list
            assertEquals(emptyList<String>(), none.map { it.key })
        } finally {
            room.close()
            context.deleteDatabase(name)
        }
    }

    @Test
    fun `version 7 becomes 8, the rows stay and a list's page tags can be kept`() {
        val name = "migration-7-8.db"
        context.deleteDatabase(name)
        SQLiteDatabase.openOrCreateDatabase(context.getDatabasePath(name).apply { parentFile?.mkdirs() }, null).use { old ->
            afterSchema(old, 7)
            old.execSQL(
                "INSERT INTO stock (area, kind, `key`, position, content, searchText, shape) VALUES ('a', 'PARTS', 'p', 0, ?, '', 1)",
                arrayOf(PART)
            )
        }
        val room = Room.databaseBuilder(context, InventoryDatabase::class.java, name)
            .addMigrations(*InventoryDatabase.MIGRATIONS).allowMainThreadQueries().build()
        try {
            val stock = RoomInventory(room, StockGate())
            assertEquals(listOf("p"), runBlocking { stock.read("a", StockKind.PARTS) }.list.map { it.key })
            runBlocking { stock.rememberTags("a", StockKind.PARTS, listOf("\"t1\"", "\"t2\"")) }
            assertEquals(listOf("\"t1\"", "\"t2\""), runBlocking { stock.tags("a", StockKind.PARTS) })
        } finally {
            room.close()
            context.deleteDatabase(name)
        }
    }

    @Test
    fun `version 8 becomes 9, waiting edits stay and the search index follows its rows`() {
        val name = "migration-8-9.db"
        context.deleteDatabase(name)
        SQLiteDatabase.openOrCreateDatabase(context.getDatabasePath(name).apply { parentFile?.mkdirs() }, null).use { old ->
            afterSchema(old, 8)
            old.execSQL(
                "INSERT INTO stock (area, kind, `key`, position, content, searchText, shape) VALUES ('a', 'PARTS', 'p', 0, ?, ?, 1)",
                arrayOf(PART, "3001pr0001\nbrick 2 x 4")
            )
            // The index as version 8 wrote it: its docids counted up and say nothing about the row.
            old.execSQL(
                "INSERT INTO stock_grams (area, kind, `key`, grams) VALUES ('a', 'PARTS', 'p', ?)",
                arrayOf(searchGrams("3001pr0001"))
            )
            old.execSQL(
                "INSERT INTO outbox (id, area, editing, created, attempts, `key`, kind) VALUES (7, 'a', ?, 42, 2, 'k-7', 'SETS')",
                arrayOf(EDIT)
            )
        }
        val room = Room.databaseBuilder(context, InventoryDatabase::class.java, name)
            .addMigrations(*InventoryDatabase.MIGRATIONS).allowMainThreadQueries().build()
        try {
            val waiting = runBlocking { RoomOutbox(room, StockGate(), BrickJson).all("a") }
            assertEquals(listOf(OutboxItem(7, Editing.SetQuantity("10001-1", 1), 42, 2, "k-7")), waiting)
            val stock = RoomInventory(room, StockGate())
            fun found(text: String) =
                runBlocking { stock.filter("a", StockKind.PARTS, FilterColumns(searchText = text)) }.list.map { it.key }
            assertEquals(listOf("p"), found("001"))
            // A new text for the row takes its old index entry with it.
            val renamed = LocalRow("p", PART, FilterColumns(searchText = "3020"))
            runBlocking { stock.applyRows("a", StockKind.PARTS, listOf(renamed), emptyList(), null) }
            assertEquals(listOf("p"), found("3020"))
            assertEquals(1, room.query("SELECT * FROM stock_grams", null).use { it.count })
        } finally {
            room.close()
            context.deleteDatabase(name)
        }
    }

    private companion object {
        const val PART = """{"part_number":"3001","color_id":5,"part_name":"Brick 2 x 4","total_quantity":3}"""
        const val EDIT = """{"type":"set_menge","setNumber":"10001-1","schritt":1}"""
    }
}
