package ch.brickinventoryapp.offline

import android.database.sqlite.SQLiteException
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.contract.mapping.asView
import ch.brickinventoryapp.contract.testing.testSetItem
import ch.brickinventoryapp.model.domain.EntryValues
import ch.brickinventoryapp.model.domain.MissingParts
import ch.brickinventoryapp.model.domain.QuantityChange
import ch.brickinventoryapp.model.json.BrickJson
import ch.brickinventoryapp.model.local.StockKind
import ch.brickinventoryapp.offline.Outbox.DiscardedItem
import ch.brickinventoryapp.offline.room.HeldRow
import ch.brickinventoryapp.offline.room.InventoryDatabase
import ch.brickinventoryapp.offline.room.RoomInventory
import ch.brickinventoryapp.offline.room.RoomOutbox
import ch.brickinventoryapp.offline.room.StockGate
import ch.brickinventoryapp.offline.testing.testOfflineStore
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * The outbox steps that touch two rows are one step on the device: queuing a held edit again and accepting an
 * item with the rebase of its followers. A trigger makes the second write fail, as a process death between both
 * would; a second RoomOutbox on the same database then reads what a restarted app would find.
 *
 * Counter-checks (seen red, each in the test it names):
 *   A  HeldEdits.resend back to `outbox.release(…)` then `queue.buffer(…)` → red “a held edit whose queuing fails
 *      stays held” (the held row is gone, nothing queued)
 *   B  `db.withTransaction` struck in RoomOutbox.accept → red “an accepted item whose followers cannot be moved
 *      stays in front” (removed, the follower still on "v1")
 *   C  RoomOutbox.release without the `item == null` branch → red “an unreadable held row is reported …”
 *   D  `db.withTransaction` struck in RoomInventory.atomically → red “an edit whose local effect fails is not queued
 *      either” (one item waits, the list without it)
 *   E  (26.12.2026) RoomOutbox.replaced() returning at once → red “the newest list of a set …” (two waiting) and “an
 *      attempt becomes the newest …”; settle() without the `dao.one(id)` check → red “an answer to a replaced list …”
 */
@RunWith(RobolectricTestRunner::class)
class OutboxStepsTest {

    private val db = Room.inMemoryDatabaseBuilder(ApplicationProvider.getApplicationContext(), InventoryDatabase::class.java)
        .allowMainThreadQueries().build()
    private val stock = RoomInventory(db, StockGate())
    private val outbox = RoomOutbox(db, StockGate(), BrickJson)
    private val store = testOfflineStore(stock, outbox, { "a" })

    private fun restarted() = RoomOutbox(db, StockGate(), BrickJson)

    private fun failing(event: String) =
        db.openHelper.writableDatabase.execSQL("CREATE TRIGGER fail BEFORE $event ON outbox BEGIN SELECT RAISE(ABORT, 'dead'); END")

    @After
    fun tearDown() = db.close()

    @Test
    fun `a held edit queued again leaves the held list, enters the outbox and the list in one step`() = runBlocking {
        store.adopt(Slots.SETS, listOf(testSetItem(setNumber = "10305-1", quantity = 1).asView()))
        outbox.hold("a", HeldItem(0, Editing.SetQuantity("10305-1", 1), 5, conflict = false, "gesperrt", 423))
        val id = outbox.held("a").first().single().id

        assertTrue(store.held.resend(id))

        assertEquals(emptyList<HeldItem>(), restarted().held("a").first())
        assertEquals(listOf(Editing.SetQuantity("10305-1", 1)), restarted().all("a").map { it.editing })
        assertEquals(2, store.read(Slots.SETS)!!.list.single().quantity)
        assertTrue("gone already", !store.held.resend(id))
    }

    @Test
    fun `an edit whose local effect fails is not queued either`() = runBlocking {
        store.adopt(Slots.SETS, listOf(testSetItem(setNumber = "10305-1", quantity = 1).asView()))
        db.openHelper.writableDatabase
            .execSQL("CREATE TRIGGER fail BEFORE UPDATE ON stock BEGIN SELECT RAISE(ABORT, 'dead'); END")

        val died = runCatching { store.queue.buffer(Editing.SetQuantity("10305-1", 1)) }.exceptionOrNull()

        assertTrue(died is SQLiteException)
        assertEquals(emptyList<OutboxItem>(), restarted().all("a"))
    }

    @Test
    fun `an online attempt is hidden while it runs and waits once it is known to be unfinished`() = runBlocking {
        val id = outbox.begin("a", Editing.SetQuantity("10305-1", 1), 5, "k1")
        assertEquals(0 to 0, restarted().count("a").first() to restarted().countOf("a", StockKind.SETS))
        assertEquals(emptyList<OutboxItem>(), restarted().all("a"))
        assertTrue("but it is on the device", restarted().any())

        outbox.waits(id)
        assertEquals(listOf(OutboxItem(id, Editing.SetQuantity("10305-1", 1), 5, 0, "k1")), restarted().all("a"))
        assertEquals(emptyList<OutboxItem>(), restarted().started("a"))
    }

    private fun missing(set: String, quantity: Int) = Editing.SetMissing(set, MissingParts(minifigs = mapOf("sw0001" to quantity)))

    @Test
    fun `the newest list of a set replaces the ones still waiting or held, and only those`() = runBlocking {
        outbox.enqueue("a", missing("10305-1", 1), 5, "k1")
        outbox.enqueue("a", Editing.SetQuantity("10305-1", 1), 5, "k2")
        outbox.enqueue("a", missing("21330-1", 4), 5, "k3")
        outbox.enqueue("b", missing("10305-1", 9), 5, "k4")
        outbox.hold("a", HeldItem(0, missing("10305-1", 2), 5, conflict = false, "gesperrt", 423))

        store.queue.buffer(missing("10305-1", 3), "k5")

        assertEquals(
            listOf(Editing.SetQuantity("10305-1", 1), missing("21330-1", 4), missing("10305-1", 3)),
            restarted().all("a").map { it.editing }
        )
        assertEquals("a held older list would undo the new one later", emptyList<HeldItem>(), restarted().held("a").first())
        assertEquals("another account's list stays", 1, restarted().all("b").size)
    }

    @Test
    fun `an attempt becomes the newest list once it waits`() = runBlocking {
        outbox.enqueue("a", missing("10305-1", 1), 5, "k1")
        val id = outbox.begin("a", missing("10305-1", 2), 5, "k2")
        assertEquals(listOf(missing("10305-1", 1)), restarted().all("a").map { it.editing })
        outbox.waits(id)
        assertEquals(listOf(missing("10305-1", 2)), restarted().all("a").map { it.editing })
    }

    @Test
    fun `an answer to a replaced list keeps nothing of it`() = runBlocking {
        val sent = outbox.enqueue("a", missing("10305-1", 1), 5, "k1")
        outbox.enqueue("a", missing("10305-1", 2), 5, "k2")
        outbox.settle(
            "a",
            sent,
            HeldItem(0, missing("10305-1", 1), 5, conflict = false),
            Outbox.DiscardedItem("k1", "10305-1", "nein", 403)
        )
        assertEquals(emptyList<HeldItem>(), restarted().held("a").first())
        assertEquals(emptyList<Outbox.DiscardedItem>(), restarted().discarded("a").first())
        assertEquals(listOf(missing("10305-1", 2)), restarted().all("a").map { it.editing })
    }

    @Test
    fun `giving up touches only the account that signs out`() = runBlocking {
        outbox.enqueue("a", Editing.SetQuantity("10305-1", 1), 5, "k1")
        outbox.begin("a", Editing.SetQuantity("10305-1", 1), 5, "k2")
        outbox.hold("a", HeldItem(0, Editing.SetQuantity("10305-1", 1), 5, conflict = false))
        outbox.enqueue("b", Editing.SetQuantity("10305-1", 2), 5, "k3")

        store.held.giveUpAll()

        assertEquals(emptyList<OutboxItem>(), restarted().all("a") + restarted().started("a"))
        assertEquals(emptyList<HeldItem>(), restarted().held("a").first())
        assertEquals("the other account's edit waits for its sign-in", listOf("k3"), restarted().all("b").map { it.key })
    }

    @Test
    fun `a held edit whose queuing fails stays held`() = runBlocking {
        val edit = Editing.EditPart("3001", 5, QuantityChange(4), owner = null, base = "v1")
        outbox.hold("a", HeldItem(0, edit, 5, conflict = true, server = EntryValues(quantity = 3, version = "v2")))
        val id = outbox.held("a").first().single().id
        failing("INSERT")

        val died = runCatching { store.held.resend(id) }.exceptionOrNull()

        assertTrue(died is SQLiteException)
        assertEquals(listOf(edit), restarted().held("a").first().map { it.editing })
        assertEquals(emptyList<OutboxItem>(), restarted().all("a"))
    }

    @Test
    fun `an accepted item whose followers cannot be moved stays in front`() = runBlocking {
        val edit = Editing.EditPart("3001", 5, QuantityChange(4), owner = null, base = "v1")
        val first = outbox.enqueue("a", edit, 1, "k1")
        outbox.enqueue("a", edit.copy(change = QuantityChange(5)), 2, "k2")
        failing("UPDATE")

        val died = runCatching { outbox.accept("a", first, Rebase(edit.entryKey, "v1", "v2"), null) }.exceptionOrNull()

        assertTrue(died is SQLiteException)
        assertEquals(listOf("k1" to "v1", "k2" to "v1"), restarted().all("a").map { it.key to it.editing.base })
    }

    @Test
    fun `an accepted item leaves and its followers carry the new version`() = runBlocking {
        val edit = Editing.EditPart("3001", 5, QuantityChange(4), owner = null, base = "v1")
        val first = outbox.enqueue("a", edit, 1, "k1")
        outbox.enqueue("a", edit.copy(change = QuantityChange(5)), 2, "k2")
        outbox.enqueue("a", Editing.EditPart("3002", 5, QuantityChange(1), owner = null, base = "v1"), 3, "k3")

        outbox.accept("a", first, Rebase(edit.entryKey, "v1", "v2"), null)

        assertEquals(listOf("k2" to "v2", "k3" to "v1"), restarted().all("a").map { it.key to it.editing.base })
    }

    @Test
    fun `an unreadable held row is reported as discarded when it is released`() = runBlocking {
        val id = db.held().add(
            HeldRow(area = "a", editing = "{kaputt", created = 5, conflict = false, message = "gesperrt", httpCode = 423)
        )

        assertNull(outbox.release("a", id))

        assertEquals(listOf(DiscardedItem("held-$id", "?", "gesperrt", 423, unreadable = true)), restarted().discarded("a").first())
        assertNull(db.held().one("a", id))
    }
}
