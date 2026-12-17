package ch.brickinventoryapp.data

import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.contract.mapping.asView
import ch.brickinventoryapp.contract.testing.testSetItem
import ch.brickinventoryapp.data.local.Reconcile
import ch.brickinventoryapp.data.local.ReconcileOutcome
import ch.brickinventoryapp.data.local.SendOutcome
import ch.brickinventoryapp.offline.Editing
import ch.brickinventoryapp.offline.Outbox.DiscardedItem
import ch.brickinventoryapp.offline.Slots
import ch.brickinventoryapp.offline.testing.InMemoryRoom
import ch.brickinventoryapp.offline.testing.testOfflineStore
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import kotlin.random.Random

/**
 * Sending the outbox against the real Room store: order, attempts and unreadable items
 * as the device stores them. Here in core-data, because sending lives here; the store
 * comes from core-offline's test fixtures.
 *
 * Counter-checks (measured in CI):
 *   B  in OutboxDao.all `ORDER BY id` → `ORDER BY id DESC` → “sends in order”
 *   C  in RoomOutbox.cleanUnreadable strike the rememberDiscarded → “an unreadable item is
 *      reported …” (no hint); in RoomOutbox.all remove again → same place (reading writes)
 *   D  in RoomOutbox.read `z.key` → `""` → “an unreadable item …” (key does not come back)
 *
 *   E  in OutboxDao.all `ORDER BY id DESC` → “random edits reach a fake server in order, each once”
 *      red at seed 1; Reconcile.jobRun moving on to the next item after a failed attempt instead of
 *      `return LATER` → only this test red (a later item overtakes, “sends in order” stays green)
 *
 * Counter-checks, measured red as patches (patch since removed):
 *   outbox-read-deletes  reading the outbox silently deletes an unreadable item again
 *       → red “an unreadable item is reported, never silently deleted, and does not block”
 *   outbox-unreadable-silently-deleted  an unreadable item is removed without leaving a hint
 *       → red “an unreadable item is reported, never silently deleted, and does not block”
 */
@RunWith(RobolectricTestRunner::class)
class ReconcileOnRoomTest {

    private val room = InMemoryRoom(ApplicationProvider.getApplicationContext())
    private val stock = room.stock
    private val outbox = room.outbox

    @After
    fun tearDown() = room.close()

    @Test
    fun `sends in order and counts attempts`() = runBlocking {
        val store = testOfflineStore(stock, outbox, { "a" })
        store.adopt(Slots.SETS, listOf(testSetItem(setNumber = "1-1", quantity = 1)).map { it.asView() })
        for (n in 1..3) store.queue.buffer(Editing.SetQuantity("1-1", n))
        assertEquals(3, outbox.count("a").first())
        assertEquals(7, store.read(Slots.SETS)!!.list.single().quantity)
        val sent = mutableListOf<Int>()
        var network = false
        val key = mutableSetOf<String>()
        val sender = answering { b, k ->
            key += k
            if (!network) {
                SendOutcome.Later
            } else {
                sent += (b as Editing.SetQuantity).step
                SendOutcome.Accepted()
            }
        }
        val sync = Reconcile(store, outbox, sender)
        assertEquals(ReconcileOutcome.LATER, sync.send())
        assertEquals(1, outbox.first("a")!!.attempts)
        network = true
        assertEquals(ReconcileOutcome.DONE, sync.send())
        assertEquals(listOf(1, 2, 3), sent)
        assertEquals("the first item carried the same key in both attempts", 3, key.size)
        assertEquals(0, outbox.count("a").first())
    }

    @Test
    fun `an unreadable item is reported, never silently deleted, and does not block`() = runBlocking {
        room.addRawOutboxRow("a", "{\"type\":\"gibt_es_nicht\",\"setNumber\":\"10001-1\"}", created = 1, key = "k0")
        outbox.enqueue("a", Editing.SetQuantity("1-1", 1), 2, "k1")
        assertEquals(Editing.SetQuantity("1-1", 1), outbox.first("a")!!.editing)
        assertEquals("the key comes back as it was stored", "k1", outbox.first("a")!!.key)
        assertEquals(1, outbox.all("a").size)
        assertEquals("Reading does not write: the unreadable item is still there", 2, outbox.count("a").first())

        val store = testOfflineStore(stock, outbox, { "a" }, clock = { 60_000L })
        val sync = Reconcile(store, outbox, answering { _, _ -> SendOutcome.Accepted() })
        assertEquals(ReconcileOutcome.DONE, sync.send())
        assertEquals(listOf(DiscardedItem("k0", "10001-1", "", null, unreadable = true)), outbox.discarded("a").first())
        assertEquals(0, outbox.count("a").first())
    }

    /**
     * Property style: per seed a random series of edits, sent by repeated runs against a fake
     * server that answers at random „later“, „accepted“ or „accepted, but the answer got lost“.
     * Whatever the answers, the server applies every edit exactly once (by its key) and in the
     * order the user made them.
     */
    @Test
    fun `random edits reach a fake server in order, each once`() = runBlocking {
        for (seed in 1..40) {
            val area = "s$seed"
            val store = testOfflineStore(stock, outbox, { area })
            store.adopt(Slots.SETS, listOf(testSetItem(setNumber = "1-1", quantity = 0)).map { it.asView() })
            val random = Random(seed)
            val steps = List(random.nextInt(1, 12)) { random.nextInt(-3, 6).takeIf { it != 0 } ?: 1 }
            for (step in steps) store.queue.buffer(Editing.SetQuantity("1-1", step))
            val applied = mutableListOf<Int>()
            val seenKeys = mutableSetOf<String>()
            val sender = answering { b, key ->
                when (random.nextInt(3)) {
                    0 -> SendOutcome.Later
                    else -> {
                        // The server's idempotency: a key it has seen changes nothing a second time.
                        if (seenKeys.add(key)) applied += (b as Editing.SetQuantity).step
                        if (random.nextBoolean()) SendOutcome.Accepted() else SendOutcome.Later
                    }
                }
            }
            val sync = Reconcile(store, outbox, sender)
            var runs = 0
            while (sync.send() == ReconcileOutcome.LATER) assert(++runs < 500) { "seed $seed: never done" }
            assertEquals("seed $seed: order or count of the applied edits", steps, applied)
            assertEquals("seed $seed: the outbox is empty", 0, outbox.count(area).first())
        }
    }
}
