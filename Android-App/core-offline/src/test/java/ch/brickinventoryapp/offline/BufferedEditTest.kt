package ch.brickinventoryapp.offline

import ch.brickinventoryapp.contract.mapping.asView
import ch.brickinventoryapp.contract.testing.testSetItem
import ch.brickinventoryapp.offline.testing.OutboxStorage
import ch.brickinventoryapp.offline.testing.StorageInventory
import ch.brickinventoryapp.offline.testing.testOfflineStore
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * An edit made offline goes into the outbox under its Idempotency-Key, shows in the list at once and wakes the
 * sending; the list's lock is free again afterwards.
 *
 * Counter-checks (pitest mutants of :core-offline, KILLED after these tests, SURVIVED before):
 *   A  OutboxQueue.buffer without planner.scheduleWork() → red "a buffered edit is queued, applied and sent"
 *   B  OutboxQueue.newKey returning "" → red "a buffered edit is queued, applied and sent" (key of the item)
 *   C  buffer() leaving the list's lock held → red "two buffered edits of one list both apply" (timeout)
 *   D  LocalApplication.sets keeping a set at quantity 0 (`m >= 0`) → red "a set counted down to zero is gone"
 */
class BufferedEditTest {

    private val outbox = OutboxStorage()
    private var scheduled = 0
    private var keys = 0
    private val store = testOfflineStore(
        StorageInventory(),
        outbox,
        { "a" },
        planner = { scheduled++ },
        keySource = { "key-${++keys}" }
    )

    private suspend fun quantities() = store.read(Slots.SETS)!!.list.associate { it.setNumber to it.quantity }

    @Test
    fun `a buffered edit is queued, applied and sent`() = runBlocking {
        store.adopt(Slots.SETS, listOf(testSetItem(setNumber = "10001-1", quantity = 1).asView()))
        assertEquals("key-1", store.queue.newKey())
        assertTrue(store.queue.buffer(Editing.SetQuantity("10001-1", 2)))
        assertEquals(listOf("key-2"), outbox.all("a").map { it.key })
        assertEquals(mapOf("10001-1" to 3), quantities())
        assertEquals("the sending is woken", 1, scheduled)
    }

    @Test
    fun `nobody signed in buffers nothing`() = runBlocking {
        val store = testOfflineStore(StorageInventory(), outbox, { null }, planner = { scheduled++ })
        assertFalse(store.queue.buffer(Editing.SetQuantity("10001-1", 1)))
        assertEquals(0, scheduled)
    }

    @Test
    fun `two buffered edits of one list both apply`() = runBlocking {
        store.adopt(Slots.SETS, listOf(testSetItem(setNumber = "10001-1", quantity = 1).asView()))
        withTimeout(TIMEOUT_MS) {
            store.queue.buffer(Editing.SetQuantity("10001-1", 1))
            store.queue.buffer(Editing.SetQuantity("10001-1", 1))
        }
        assertEquals(mapOf("10001-1" to 3), quantities())
    }

    @Test
    fun `a set counted down to zero is gone`() = runBlocking {
        store.adopt(
            Slots.SETS,
            listOf(testSetItem(setNumber = "10001-1", quantity = 1), testSetItem(setNumber = "10002-1", quantity = 2)).map { it.asView() }
        )
        store.applyChange(Editing.SetQuantity("10001-1", -1))
        store.applyChange(Editing.SetQuantity("10002-1", -1))
        assertEquals(mapOf("10002-1" to 1), quantities())
    }

    private companion object {
        const val TIMEOUT_MS = 5_000L
    }
}
