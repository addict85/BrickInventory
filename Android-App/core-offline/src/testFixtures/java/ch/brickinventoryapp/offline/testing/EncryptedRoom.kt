package ch.brickinventoryapp.offline.testing

import android.content.Context
import androidx.room.Room
import ch.brickinventoryapp.model.json.BrickJson
import ch.brickinventoryapp.model.util.LockWipe
import ch.brickinventoryapp.offline.LocalInventory
import ch.brickinventoryapp.offline.Outbox
import ch.brickinventoryapp.offline.room.EncryptedInventoryFactory
import ch.brickinventoryapp.offline.room.InventoryDatabase
import ch.brickinventoryapp.offline.room.RoomInventory
import ch.brickinventoryapp.offline.room.RoomOutbox
import ch.brickinventoryapp.offline.room.StockGate
import ch.brickinventoryapp.security.StoreKey

/**
 * The stock exactly as the app opens it (SQLCipher under the store key), for device tests of the layers
 * above, which may not see the database classes; InMemoryRoom is the plain-SQLite twin for Robolectric.
 */
class EncryptedRoom(context: Context, store: StoreKey, name: String) : AutoCloseable {
    private val db = InventoryDatabase.build(
        Room.databaseBuilder(context, InventoryDatabase::class.java, name)
            .openHelperFactory(EncryptedInventoryFactory(context, store, LockWipe())),
    )
    val stock: LocalInventory = RoomInventory(db, StockGate())
    val outbox: Outbox = RoomOutbox(db, StockGate(), BrickJson)

    override fun close() = db.close()
}
