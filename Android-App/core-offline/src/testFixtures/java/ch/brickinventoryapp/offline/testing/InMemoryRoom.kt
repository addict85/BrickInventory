package ch.brickinventoryapp.offline.testing

import android.content.Context
import androidx.room.Room
import ch.brickinventoryapp.model.json.BrickJson
import ch.brickinventoryapp.offline.LocalInventory
import ch.brickinventoryapp.offline.Outbox
import ch.brickinventoryapp.offline.room.InventoryDatabase
import ch.brickinventoryapp.offline.room.OutboxRow
import ch.brickinventoryapp.offline.room.RoomInventory
import ch.brickinventoryapp.offline.room.RoomOutbox
import ch.brickinventoryapp.offline.room.StockGate

/**
 * The device's Room store in memory, for tests of the layers above it: they run the
 * real queries without seeing the database, which stays internal to core-offline.
 */
class InMemoryRoom(context: Context) : AutoCloseable {
    private val db = Room.inMemoryDatabaseBuilder(context, InventoryDatabase::class.java).allowMainThreadQueries().build()
    val stock: LocalInventory = RoomInventory(db, StockGate())
    val outbox: Outbox = RoomOutbox(db, StockGate(), BrickJson)

    /** An outbox row exactly as stored, past the serializer — as an older app version wrote it. */
    suspend fun addRawOutboxRow(area: String, json: String, created: Long, key: String) {
        db.outbox().addOne(OutboxRow(area = area, editing = json, created = created, key = key))
    }

    /** From now on every [event] (INSERT, UPDATE, DELETE) on the [table] fails, as a process death at that write would. */
    fun failing(event: String, table: String = "outbox") =
        db.openHelper.writableDatabase.execSQL("CREATE TRIGGER fail BEFORE $event ON $table BEGIN SELECT RAISE(ABORT, 'dead'); END")

    /** The restarted app: writes work again. */
    fun healed() = db.openHelper.writableDatabase.execSQL("DROP TRIGGER IF EXISTS fail")

    override fun close() = db.close()
}
