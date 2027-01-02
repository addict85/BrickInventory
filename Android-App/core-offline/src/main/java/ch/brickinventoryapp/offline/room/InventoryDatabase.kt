package ch.brickinventoryapp.offline.room

import androidx.room.ColumnInfo
import androidx.room.Dao
import androidx.room.Database
import androidx.room.Entity
import androidx.room.ExperimentalRoomApi
import androidx.room.Index
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.PrimaryKey
import androidx.room.Query
import androidx.room.RoomDatabase
import androidx.room.Transaction
import androidx.room.Update
import androidx.room.migration.Migration
import androidx.sqlite.db.SupportSQLiteDatabase
import ch.brickinventoryapp.offline.LegacyNames
import kotlinx.coroutines.flow.Flow
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.util.UUID
import java.util.concurrent.TimeUnit

/**
 * A row of a local list: the server model as JSON ([content]) and next to it the columns the server filters
 * by. Without network the same query answers the search here; a new display field still needs no migration,
 * only a new filter does. [shape] is the stored form's version (since 6), so reading parses the text once.
 * The index serves `ORDER BY position`: the primary key covers only area and kind before it.
 */
@Entity(tableName = "stock", primaryKeys = ["area", "kind", "key"], indices = [Index("area", "kind", "position")])
internal data class InventoryRow(
    val area: String,
    val kind: String,
    val key: String,
    val position: Int,
    val content: String,
    @ColumnInfo(defaultValue = "''") val searchText: String = "",
    val theme: String? = null,
    val storageLocation: String? = null,
    val color: String? = null,
    val category: String? = null,
    val sparePart: Boolean? = null,
    val condition: String? = null,
    val shape: Int? = null,
)

/** What moves when a list changes: its revision (rows) and its state (the server's delivery). */
internal data class ListMark(val revision: Long?, val state: Long?)

/** When the server last delivered a list — for „Offline – Stand von …“. */
@Entity(tableName = "stock_state", primaryKeys = ["area", "kind"])
internal data class InventoryStatus(val area: String, val kind: String, val state: Long)

/**
 * Counts the writes that changed a list (since version 7). Watching this one row instead of the list lets
 * OfflineStore.altered() see a change without decoding every row on every write to `stock`.
 */
@Entity(tableName = "stock_revision", primaryKeys = ["area", "kind"])
internal data class InventoryRevision(val area: String, val kind: String, val revision: Long)

/**
 * The server's page tags (ETag) of a list, joined by line breaks (since version 8). A table of its own: writing
 * them must not wake the observers of the rows or the state.
 */
@Entity(tableName = "stock_tag", primaryKeys = ["area", "kind"])
internal data class InventoryTags(val area: String, val kind: String, val tags: String)

/**
 * An outbox item; [id] rises and is the order of sending.
 * [key] is the item's Idempotency-Key (since version 2). [kind] is the list it changes (since 6), so a run can
 * count what still waits per list; null for an item written before, which then counts for every list.
 * [direct] (since 9): the online attempt of this edit is still running; it waits for nobody and is not shown. Left
 * behind by a dead process, it becomes an ordinary waiting item (Outbox.started).
 */
@Entity(tableName = "outbox", indices = [Index("area")])
internal data class OutboxRow(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val area: String,
    val editing: String,
    val created: Long,
    val attempts: Int = 0,
    @ColumnInfo(defaultValue = "''") val key: String,
    val kind: String? = null,
    @ColumnInfo(defaultValue = "0") val direct: Boolean = false,
)

/**
 * An edit the server did not take over and that waits for the user (since version 5): a conflict with a
 * newer change ([server] its state as JSON) or a refusal worth another attempt. [editing] lies in the
 * outbox's own form, so „apply anyway“ can queue it again.
 */
@Entity(tableName = "outbox_held", indices = [Index("area")])
internal data class HeldRow(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val area: String,
    val editing: String,
    val created: Long,
    val conflict: Boolean,
    @ColumnInfo(defaultValue = "''") val message: String = "",
    val httpCode: Int? = null,
    val server: String? = null,
)

@Dao
internal abstract class InventoryDao {
    @Query("SELECT * FROM stock WHERE area = :area AND kind = :kind ORDER BY position")
    abstract fun observe(area: String, kind: String): Flow<List<InventoryRow>>

    @Query("SELECT * FROM stock WHERE area = :area AND kind = :kind AND `key` = :key")
    abstract fun observeOne(area: String, kind: String, key: String): Flow<InventoryRow?>

    @Query("SELECT * FROM stock WHERE area = :area AND kind = :kind ORDER BY position")
    abstract suspend fun read(area: String, kind: String): List<InventoryRow>

    /** The filters as at the server; a null parameter does not restrict. [search] or [searchAlso] is a LIKE pattern. */
    @Query(FILTER)
    abstract suspend fun filter(
        area: String,
        kind: String,
        grams: String?,
        search: String?,
        theme: String?,
        storageLocation: String?,
        color: String?,
        category: String?,
        sparePart: Boolean?,
        condition: String?,
        gramsAlso: String?,
        searchAlso: String?,
    ): List<InventoryRow>

    @Query("SELECT state FROM stock_state WHERE area = :area AND kind = :kind")
    abstract suspend fun state(area: String, kind: String): Long?

    @Insert
    abstract suspend fun addOne(rows: List<InventoryRow>)

    @Update
    abstract suspend fun refresh(rows: List<InventoryRow>)

    /** At most [KEYS_PER_STATEMENT] keys: SQLite refuses more than 32,766 variables in one statement. */
    @Query("DELETE FROM stock WHERE area = :area AND kind = :kind AND `key` IN (:key)")
    abstract suspend fun deleteSome(area: String, kind: String, key: List<String>)

    suspend fun deleteKeys(area: String, kind: String, key: Collection<String>) =
        key.chunked(KEYS_PER_STATEMENT).forEach { deleteSome(area, kind, it) }

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    abstract suspend fun setStatus(state: InventoryStatus)

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    abstract suspend fun addGrams(rows: List<InventoryGrams>)

    /** By docid ([gramsId]): any other column makes FTS4 read the whole index for every statement. */
    @Query("DELETE FROM stock_grams WHERE rowid IN (:ids)")
    abstract suspend fun deleteSomeGrams(ids: List<Long>)

    private suspend fun unindexed(rows: List<InventoryRow>) =
        rows.filter { it.hasGrams() }.map { gramsId(it.area, it.kind, it.key) }.chunked(KEYS_PER_STATEMENT).forEach { deleteSomeGrams(it) }

    @Query("DELETE FROM stock_grams WHERE area != :area")
    abstract suspend fun deleteOtherGrams(area: String)

    @Query("DELETE FROM stock_grams")
    abstract suspend fun emptyGrams()

    /** The index follows every write of rows; only rows with a search text of three characters have pieces. */
    private suspend fun indexed(rows: List<InventoryRow>) {
        val grams = rows.mapNotNull(::gramsOf)
        if (grams.isNotEmpty()) addGrams(grams)
    }

    @Query("SELECT * FROM stock WHERE area = :area AND kind = :kind AND `key` IN (:key)")
    abstract suspend fun some(area: String, kind: String, key: List<String>): List<InventoryRow>

    /** The rows whose key lies in [[from], [to]), over the primary key; every key for null bounds is [read]. */
    @Query("SELECT * FROM stock WHERE area = :area AND kind = :kind AND `key` >= :from AND `key` < :to ORDER BY position")
    abstract suspend fun between(area: String, kind: String, from: String, to: String): List<InventoryRow>

    @Query("SELECT COALESCE(MAX(position), -1) + 1 FROM stock WHERE area = :area AND kind = :kind")
    abstract suspend fun nextPosition(area: String, kind: String): Int

    @Query("SELECT COALESCE(MIN(position), 0) FROM stock WHERE area = :area AND kind = :kind")
    abstract suspend fun firstPosition(area: String, kind: String): Int

    @Query("UPDATE stock_revision SET revision = revision + 1 WHERE area = :area AND kind = :kind")
    abstract suspend fun raiseRevision(area: String, kind: String): Int

    @Insert(onConflict = OnConflictStrategy.IGNORE)
    abstract suspend fun firstRevision(row: InventoryRevision)

    @Query("SELECT revision FROM stock_revision WHERE area = :area AND kind = :kind")
    abstract fun observeRevision(area: String, kind: String): Flow<Long?>

    /** Revision and state in one query: a write that moves both emits once, not twice. */
    @Query(
        "SELECT (SELECT revision FROM stock_revision WHERE area = :area AND kind = :kind) AS revision, " +
            "(SELECT state FROM stock_state WHERE area = :area AND kind = :kind) AS state"
    )
    abstract fun observeMark(area: String, kind: String): Flow<ListMark>

    private suspend fun bump(area: String, kind: String) {
        if (raiseRevision(area, kind) == 0) firstRevision(InventoryRevision(area, kind, 1))
    }

    /**
     * All or nothing: a reader never sees a half-replaced list. An unchanged list writes no row, a changed one
     * only its differences ([writeDifferences]): a periodic refresh of thousands of rows mostly changes none.
     */
    @Transaction
    open suspend fun replace(area: String, kind: String, rows: List<InventoryRow>, state: Long?) {
        val changed = writeDifferences(area, kind, rows)
        if (state != null) setStatus(InventoryStatus(area, kind, state))
        if (changed) bump(area, kind)
    }

    /** One row in place; see LocalInventory.upsertOne. */
    @Transaction
    open suspend fun upsertOne(area: String, kind: String, key: String, row: InventoryRow?, replaces: String?, state: Long?) {
        applyRows(area, kind, listOfNotNull(row), listOfNotNull(replaces, key.takeIf { row == null }), state, front = false)
    }

    /** Some rows in place, the others neither read nor written; see LocalInventory.applyRows. One revision step for all. */
    @Transaction
    open suspend fun applyRows(area: String, kind: String, rows: List<InventoryRow>, removed: List<String>, state: Long?, front: Boolean) {
        val old = (rows.map { it.key } + removed).distinct().chunked(KEYS_PER_STATEMENT)
            .flatMap { some(area, kind, it) }.associateBy { it.key }
        val gone = removed.mapNotNull { old[it] }
        if (gone.isNotEmpty()) deleteKeys(area, kind, gone.map { it.key })
        val (known, fresh) = rows.partition { it.key in old }
        val changed = known.map { it.copy(position = old.getValue(it.key).position) }.filter { it != old[it.key] }
        if (changed.isNotEmpty()) refresh(changed)
        if (fresh.isNotEmpty()) {
            val start = if (front) firstPosition(area, kind) - fresh.size else nextPosition(area, kind)
            addOne(fresh.mapIndexed { i, row -> row.copy(position = start + i) })
        }
        val search = changed.filter { it.searchText != old[it.key]?.searchText }
        unindexed(gone + search.mapNotNull { old[it.key] })
        indexed(search + fresh)
        if (state != null) setStatus(InventoryStatus(area, kind, state))
        if (gone.isNotEmpty() || changed.isNotEmpty() || fresh.isNotEmpty()) bump(area, kind)
    }

    /**
     * [row] behind the others of its kind, replacing a row with the same key. One transaction: two writers
     * would otherwise read the same last position, and the position comes from SQL instead of every row read.
     */
    @Transaction
    open suspend fun append(row: InventoryRow) {
        val position = nextPosition(row.area, row.kind)
        deleteKeys(row.area, row.kind, listOf(row.key))
        addOne(listOf(row.copy(position = position)))
    }

    /** Bring the list to [rows] while writing only differences: a local edit usually changes one row, not hundreds. */
    @Transaction
    open suspend fun syncRows(area: String, kind: String, rows: List<InventoryRow>) {
        if (writeDifferences(area, kind, rows)) bump(area, kind)
    }

    /**
     * Writes new, changed and gone rows of [rows] and their index pieces; true if any row differed. Positions
     * follow [positions], so a staying row keeps its place and an unchanged row compares equal.
     */
    private suspend fun writeDifferences(area: String, kind: String, rows: List<InventoryRow>): Boolean {
        val old = read(area, kind).associateBy { it.key }
        val pos = positions(old.mapValues { it.value.position }, rows.map { it.key })
        val newValue = rows.mapIndexed { i, row -> row.copy(position = pos[i]) }
        val gone = old.keys - newValue.map { it.key }.toSet()
        if (gone.isNotEmpty()) deleteKeys(area, kind, gone)
        val (known, fresh) = newValue.filter { old[it.key] != it }.partition { it.key in old }
        if (known.isNotEmpty()) refresh(known)
        if (fresh.isNotEmpty()) addOne(fresh)
        val search = known.filter { it.searchText != old[it.key]?.searchText }
        unindexed((gone + search.map { it.key }).map { old.getValue(it) })
        indexed(search + fresh)
        return gone.isNotEmpty() || known.isNotEmpty() || fresh.isNotEmpty()
    }

    @Query("SELECT tags FROM stock_tag WHERE area = :area AND kind = :kind")
    abstract suspend fun tags(area: String, kind: String): String?

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    abstract suspend fun setTags(row: InventoryTags)

    @Query("DELETE FROM stock_tag WHERE area = :area AND kind = :kind")
    abstract suspend fun forgetTags(area: String, kind: String)

    @Query("DELETE FROM stock_tag WHERE area != :area")
    abstract suspend fun deleteOtherTags(area: String)

    @Query("DELETE FROM stock_tag")
    abstract suspend fun emptyTags()

    @Query("DELETE FROM stock WHERE area != :area")
    abstract suspend fun deleteOtherRows(area: String)

    @Query("DELETE FROM stock_state WHERE area != :area")
    abstract suspend fun deleteOtherStates(area: String)

    @Query("DELETE FROM stock_revision WHERE area != :area")
    abstract suspend fun deleteOtherRevisions(area: String)

    @Query("DELETE FROM stock_revision")
    abstract suspend fun emptyRevisions()

    @Query("DELETE FROM stock")
    abstract suspend fun emptyRows()

    @Query("DELETE FROM stock_state")
    abstract suspend fun emptyStates()
}

/** Well below SQLite's limit of 32,766 variables, and few enough that one statement stays short. */
private const val KEYS_PER_STATEMENT = 500

/** The query of [InventoryDao.filter]; [grams] narrows by the index first. */
private const val FILTER = """SELECT * FROM stock WHERE area = :area AND kind = :kind
        AND (:grams IS NULL OR `key` IN (SELECT `key` FROM stock_grams WHERE stock_grams MATCH :grams AND area = :area AND kind = :kind)
            OR (:gramsAlso IS NOT NULL AND
                `key` IN (SELECT `key` FROM stock_grams WHERE stock_grams MATCH :gramsAlso AND area = :area AND kind = :kind)))
        AND (:search IS NULL OR searchText LIKE :search ESCAPE '\' OR searchText LIKE :searchAlso ESCAPE '\')
        AND (:theme IS NULL OR theme = :theme) AND (:storageLocation IS NULL OR storageLocation = :storageLocation)
        AND (:color IS NULL OR color = :color) AND (:category IS NULL OR category = :category)
        AND (:sparePart IS NULL OR sparePart = :sparePart) AND (:condition IS NULL OR condition = :condition)
        ORDER BY position"""

@Dao
internal interface OutboxDao {
    // Everything but started() leaves out the edits whose online attempt still runs.
    @Query("SELECT COUNT(*) FROM outbox WHERE area = :area AND direct = 0")
    fun count(area: String): Flow<Int>

    /** Items of [kind], and those of unknown kind written before version 6. */
    @Query("SELECT COUNT(*) FROM outbox WHERE area = :area AND direct = 0 AND (kind = :kind OR kind IS NULL)")
    suspend fun countOf(area: String, kind: String): Int

    @Insert
    suspend fun addOne(row: OutboxRow): Long

    @Query("SELECT * FROM outbox WHERE area = :area AND direct = 0 ORDER BY id")
    suspend fun all(area: String): List<OutboxRow>

    @Query("SELECT * FROM outbox WHERE area = :area AND direct = 1 ORDER BY id")
    suspend fun started(area: String): List<OutboxRow>

    @Query("SELECT * FROM outbox WHERE id = :id")
    suspend fun one(id: Long): OutboxRow?

    @Query("UPDATE outbox SET direct = 0 WHERE id = :id")
    suspend fun waits(id: Long)

    @Query("SELECT EXISTS(SELECT 1 FROM outbox)")
    suspend fun any(): Boolean

    @Query("DELETE FROM outbox WHERE area = :area")
    suspend fun emptyArea(area: String)

    @Query("DELETE FROM outbox WHERE id = :id")
    suspend fun remove(id: Long)

    @Query("UPDATE outbox SET attempts = attempts + 1 WHERE id = :id")
    suspend fun attemptFailed(id: Long)

    @Query("UPDATE outbox SET editing = :editing WHERE id = :id")
    suspend fun rewrite(id: Long, editing: String)
}

@Dao
internal interface HeldDao {
    @Insert
    suspend fun add(row: HeldRow): Long

    @Query("SELECT * FROM outbox_held WHERE area = :area ORDER BY id")
    fun observe(area: String): Flow<List<HeldRow>>

    @Query("SELECT * FROM outbox_held WHERE area = :area ORDER BY id")
    suspend fun all(area: String): List<HeldRow>

    @Query("SELECT * FROM outbox_held WHERE area = :area AND id = :id")
    suspend fun one(area: String, id: Long): HeldRow?

    @Query("DELETE FROM outbox_held WHERE id = :id")
    suspend fun remove(id: Long)

    @Query("SELECT EXISTS(SELECT 1 FROM outbox_held)")
    suspend fun any(): Boolean

    @Query("DELETE FROM outbox_held WHERE area = :area")
    suspend fun emptyArea(area: String)
}

/**
 * Whoever changes the schema raises the version, writes a migration and checks in
 * the schema from core-offline/schemas: the outbox carries changes that exist only
 * here — a destructive fresh start would lose them.
 */
@Database(
    entities = [
        InventoryRow::class, InventoryStatus::class, OutboxRow::class, HeldRow::class, InventoryRevision::class, InventoryGrams::class,
        InventoryTags::class,
    ],
    version = 9,
    exportSchema = true,
)
internal abstract class InventoryDatabase : RoomDatabase() {
    abstract fun stock(): InventoryDao
    abstract fun outbox(): OutboxDao
    abstract fun held(): HeldDao

    companion object {
        const val NAME = LegacyNames.STOCK_DATABASE

        /** All migrations, in the order of the versions. */
        val MIGRATIONS: Array<Migration> =
            arrayOf(MIGRATION_1_2, MIGRATION_2_3, MIGRATION_3_4, MIGRATION_4_5, MIGRATION_5_6, MIGRATION_6_7, MIGRATION_7_8, MIGRATION_8_9)

        /**
         * Room closes the database once nothing has used it for [autoCloseMs]; with auto-close on, Room also
         * asks whether its database is still open before each use, so one LaterOpened.lock closed reopens
         * after unlocking instead of failing.
         */
        @OptIn(ExperimentalRoomApi::class)
        fun build(builder: RoomDatabase.Builder<InventoryDatabase>, autoCloseMs: Long = AUTO_CLOSE_MS): InventoryDatabase =
            builder.addMigrations(*MIGRATIONS).setAutoCloseTimeout(autoCloseMs, TimeUnit.MILLISECONDS).build()

        /**
         * Auto-close must stay on (it is how a file StockLock closed reopens), but the device lock does not rely
         * on its timeout: StockLock closes at once. Unlocked, every close costs a SQLCipher reopen and Room's
         * observer setup on the next read; 5 minutes spans a session's pauses and still frees the file soon
         * after the app went to the background.
         */
        private val AUTO_CLOSE_MS = TimeUnit.MINUTES.toMillis(5)
    }
}

/**
 * 1 → 2: every waiting item gets its Idempotency-Key. One that was already
 * sent once before the update carried none; from now on it has a
 * fixed one, so that its further attempts take effect only once at the server.
 */
internal val MIGRATION_1_2 = object : Migration(1, 2) {
    override fun migrate(db: SupportSQLiteDatabase) {
        db.execSQL("ALTER TABLE `ausgang` ADD COLUMN `schluessel` TEXT NOT NULL DEFAULT ''")
        val ids = mutableListOf<Long>()
        db.query("SELECT id FROM `ausgang`").use { c -> while (c.moveToNext()) ids += c.getLong(0) }
        for (id in ids) db.execSQL("UPDATE `ausgang` SET `schluessel` = ? WHERE id = ?", arrayOf<Any>(UUID.randomUUID().toString(), id))
    }
}

/**
 * 2 → 3: filter columns. The stored lists stay and get their values from the JSON next to them — otherwise
 * the search without network would find nothing until the next sync. Reading goes via [ColumnsVersion2],
 * never via today's models; an unreadable row would be dropped on reading anyway, here it goes right away.
 */
internal val MIGRATION_2_3 = object : Migration(2, 3) {
    override fun migrate(db: SupportSQLiteDatabase) {
        db.execSQL("ALTER TABLE `bestand` ADD COLUMN `suchtext` TEXT NOT NULL DEFAULT ''")
        for (column in listOf("thema", "lagerort", "farbe", "kategorie")) db.execSQL("ALTER TABLE `bestand` ADD COLUMN `$column` TEXT")
        db.execSQL("ALTER TABLE `bestand` ADD COLUMN `ersatzteil` INTEGER")
        db.execSQL("ALTER TABLE `bestand` ADD COLUMN `zustand` TEXT")
        val rows = mutableListOf<Array<String>>()
        db.query("SELECT bereich, art, schluessel, inhalt FROM `bestand`").use { c ->
            while (c.moveToNext()) rows += Array(4) { c.getString(it) }
        }
        for ((area, kind, key, content) in rows) {
            val limit = arrayOf<Any?>(area, kind, key)
            val m = ColumnsVersion2.from(kind, content)
            if (m == null) {
                db.execSQL("DELETE FROM `bestand` WHERE bereich = ? AND art = ? AND schluessel = ?", limit)
            } else {
                db.execSQL(
                    "UPDATE `bestand` SET suchtext = ?, thema = ?, lagerort = ?, farbe = ?, kategorie = ?, " +
                        "ersatzteil = ?, zustand = ? WHERE bereich = ? AND art = ? AND schluessel = ?",
                    arrayOf<Any?>(
                        m.searchText.orEmpty(),
                        m.theme,
                        m.storageLocation,
                        m.color,
                        m.category,
                        m.sparePart?.let { if (it) 1 else 0 },
                        m.condition,
                        *limit
                    )
                )
            }
        }
    }
}

/**
 * 3 → 4: tables, columns and list kinds get English names. Renaming keeps every row,
 * the outbox order (id) and the defaults; the outbox index is rebuilt under Room's new name.
 * The names of version 3 stay literal here: a migration must not follow later renames.
 */
internal val MIGRATION_3_4 = object : Migration(3, 4) {
    override fun migrate(db: SupportSQLiteDatabase) {
        db.execSQL("DROP INDEX IF EXISTS `index_ausgang_bereich`")
        for ((table, columns) in COLUMNS_RENAMED_IN_4) {
            for ((old, new) in columns) db.execSQL("ALTER TABLE `$table` RENAME COLUMN `$old` TO `$new`")
            db.execSQL("ALTER TABLE `$table` RENAME TO `${TABLES_RENAMED_IN_4.getValue(table)}`")
        }
        db.execSQL("CREATE INDEX IF NOT EXISTS `index_outbox_area` ON `outbox` (`area`)")
        for (table in listOf("stock", "stock_state")) {
            for ((old, new) in KINDS_RENAMED_IN_4) db.execSQL("UPDATE `$table` SET `kind` = ? WHERE `kind` = ?", arrayOf<Any>(new, old))
        }
    }
}

/**
 * 4 → 5: the table for edits the server did not take over (conflict or refusal) until the user decides.
 * Only a new table: the outbox and the lists stay as they are.
 */
internal val MIGRATION_4_5 = object : Migration(4, 5) {
    override fun migrate(db: SupportSQLiteDatabase) {
        db.execSQL(
            "CREATE TABLE IF NOT EXISTS `outbox_held` (`id` INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, " +
                "`area` TEXT NOT NULL, `editing` TEXT NOT NULL, `created` INTEGER NOT NULL, `conflict` INTEGER NOT NULL, " +
                "`message` TEXT NOT NULL DEFAULT '', `httpCode` INTEGER, `server` TEXT)"
        )
        db.execSQL("CREATE INDEX IF NOT EXISTS `index_outbox_held_area` ON `outbox_held` (`area`)")
    }
}

/**
 * 5 → 6: the stored form's version gets its own column, the list order an index, an outbox item its list kind.
 * Only rows naming a `fassung` are parsed here; all others are version 1. Outbox items keep kind null:
 * reading them would hang the migration on today's outbox form, and null counts them for every list.
 */
internal val MIGRATION_5_6 = object : Migration(5, 6) {
    override fun migrate(db: SupportSQLiteDatabase) {
        db.execSQL("ALTER TABLE `stock` ADD COLUMN `shape` INTEGER")
        db.execSQL("ALTER TABLE `outbox` ADD COLUMN `kind` TEXT")
        db.execSQL("CREATE INDEX IF NOT EXISTS `index_stock_area_kind_position` ON `stock` (`area`, `kind`, `position`)")
        db.execSQL("UPDATE `stock` SET `shape` = 1 WHERE `content` NOT LIKE '%\"fassung\"%'")
        val named = mutableListOf<Array<String>>()
        db.query("SELECT area, kind, `key`, content FROM `stock` WHERE `shape` IS NULL").use { c ->
            while (c.moveToNext()) named += Array(4) { c.getString(it) }
        }
        for ((area, kind, key, content) in named) {
            val shape = storedShape(content) ?: continue
            db.execSQL("UPDATE `stock` SET `shape` = ? WHERE area = ? AND kind = ? AND `key` = ?", arrayOf<Any>(shape, area, kind, key))
        }
    }
}

/**
 * 6 → 7: the revision marks (OfflineStore.altered) and the search index (SearchGrams.kt). The index is filled from
 * the rows already stored, so an offline search keeps finding them before the next sync.
 */
internal val MIGRATION_6_7 = object : Migration(6, 7) {
    override fun migrate(db: SupportSQLiteDatabase) {
        db.execSQL(
            "CREATE TABLE IF NOT EXISTS `stock_revision` (`area` TEXT NOT NULL, `kind` TEXT NOT NULL, " +
                "`revision` INTEGER NOT NULL, PRIMARY KEY(`area`, `kind`))"
        )
        db.execSQL(GRAMS_TABLE_7)
        val rows = mutableListOf<Array<String>>()
        db.query("SELECT area, kind, `key`, searchText FROM `stock` WHERE length(searchText) >= 3").use { c ->
            while (c.moveToNext()) rows += Array(4) { c.getString(it) }
        }
        for ((area, kind, key, text) in rows) {
            db.execSQL(
                "INSERT INTO `stock_grams` (area, kind, `key`, grams) VALUES (?, ?, ?, ?)",
                arrayOf<Any>(area, kind, key, searchGrams(text)),
            )
        }
    }
}

/** 7 → 8: the page tags of the lists. Only a new table; without tags the next refresh simply asks unconditionally. */
internal val MIGRATION_7_8 = object : Migration(7, 8) {
    override fun migrate(db: SupportSQLiteDatabase) {
        db.execSQL(
            "CREATE TABLE IF NOT EXISTS `stock_tag` (`area` TEXT NOT NULL, `kind` TEXT NOT NULL, `tags` TEXT NOT NULL, " +
                "PRIMARY KEY(`area`, `kind`))"
        )
    }
}

/**
 * 8 → 9: the outbox keeps an edit from before its online attempt on (`direct`), and the search index gets docids that
 * follow from the row ([gramsId]). Waiting items stay as they are; the index is refilled from the stored rows.
 */
internal val MIGRATION_8_9 = object : Migration(8, 9) {
    override fun migrate(db: SupportSQLiteDatabase) {
        db.execSQL("ALTER TABLE `outbox` ADD COLUMN `direct` INTEGER NOT NULL DEFAULT 0")
        db.execSQL("DELETE FROM `stock_grams`")
        db.query("SELECT area, kind, `key`, searchText FROM `stock` WHERE length(searchText) >= 3").use { c ->
            while (c.moveToNext()) {
                val (area, kind, key, text) = List(4) { c.getString(it) }
                db.execSQL(
                    "INSERT INTO `stock_grams` (docid, area, kind, `key`, grams) VALUES (?, ?, ?, ?, ?)",
                    arrayOf<Any>(gramsId(area, kind, key), area, kind, key, searchGrams(text)),
                )
            }
        }
    }
}

/** Room's statement for the index table of version 7, literal: a later change to the entity must not alter it. */
internal const val GRAMS_TABLE_7 = "CREATE VIRTUAL TABLE IF NOT EXISTS `stock_grams` USING FTS4(`area` TEXT NOT NULL, " +
    "`kind` TEXT NOT NULL, `key` TEXT NOT NULL, `grams` TEXT NOT NULL, notindexed=`area`, notindexed=`kind`, notindexed=`key`)"

/** The `fassung` of a stored row, 1 without it; null if the text is no JSON object (it stays for the reader to judge). */
internal fun storedShape(content: String): Int? = runCatching {
    val field = Json.parseToJsonElement(content).jsonObject["fassung"]
    if (field == null) 1 else field.jsonPrimitive.int
}.getOrNull()

internal val TABLES_RENAMED_IN_4 = mapOf("bestand" to "stock", "bestand_stand" to "stock_state", "ausgang" to "outbox")

internal val COLUMNS_RENAMED_IN_4: Map<String, List<Pair<String, String>>> = mapOf(
    "bestand" to listOf(
        "bereich" to "area", "art" to "kind", "schluessel" to "key", "inhalt" to "content", "suchtext" to "searchText",
        "thema" to "theme", "lagerort" to "storageLocation", "farbe" to "color", "kategorie" to "category",
        "ersatzteil" to "sparePart", "zustand" to "condition",
    ),
    "bestand_stand" to listOf("bereich" to "area", "art" to "kind", "stand" to "state"),
    "ausgang" to listOf(
        "bereich" to "area", "bearbeitung" to "editing", "erstellt" to "created", "versuche" to "attempts", "schluessel" to "key",
    ),
)

/** The column `kind` holds the name of the list kind (StockKind); version 3 wrote the former names. */
internal val KINDS_RENAMED_IN_4 = listOf(
    "MERKLISTE" to "WANTED_LIST", "TEILE" to "PARTS", "FIGUREN" to "FIGURES", "MANUELLE_TEILE" to "MANUAL_PARTS",
    "MANUELLE_FIGUREN" to "MANUAL_FIGURES", "GUTSCHEINE" to "VOUCHERS", "PREISALARME" to "PRICE_ALARMS",
    "LAGERORTE" to "STORAGE_LOCATIONS", "KENNZAHLEN" to "METRICS", "KATALOG_META" to "CATALOG_META",
)
