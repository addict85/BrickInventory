package ch.brickinventoryapp.datasync

import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.data.repository.SendOutcome
import ch.brickinventoryapp.model.domain.EntryRequest
import ch.brickinventoryapp.model.domain.ManualPartView
import ch.brickinventoryapp.model.domain.QuantityChange
import ch.brickinventoryapp.offline.CreatedSet
import ch.brickinventoryapp.offline.Editing
import ch.brickinventoryapp.offline.Slots
import ch.brickinventoryapp.offline.testing.InMemoryRoom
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
 * A run that dies between the server's answer and the end of its outbox step, and the restarted app after it: a
 * fresh Reconcile on the same Room database. The death is a trigger that fails a write on the outbox, or a sender
 * that throws while fetching a created set's tile. Whatever the moment, the server sees each edit take effect once,
 * the device's own edit never comes back as a conflict, and a created set still gets its tile.
 *
 * Counter-checks (each seen red):
 *   A  `db.withTransaction` struck in RoomOutbox.accept → red “an accept that dies before its followers move …”
 *      (the follower stays on "v1" and is held as a conflict)
 *   B  `db.withTransaction` struck in RoomOutbox.settle and `atomically` in unaccepted, which each suffice → red
 *      “a conflict that dies before it leaves …” (held twice)
 *   D  `atomically` struck in OutboxQueue.unaccepted → red “a refusal that dies before its list forgets the tags …”
 *   C  RoomOutbox.accept not recording `created` → red “a set created by a run that died …” (nothing adopted)
 */
@RunWith(RobolectricTestRunner::class)
class ReconcileAfterDeathTest {

    private val room = InMemoryRoom(ApplicationProvider.getApplicationContext())
    private val server = FakeServer()
    private val edit = Editing.EditPart("3001", 5, QuantityChange(4), owner = null, base = "v1")

    /** The app as it starts: new objects, the database of the run before. */
    // The rows are dated 1..2 ms; the store's clock a minute later, so the outbox does not hold them as too old.
    private fun started() = Reconcile(testOfflineStore(room.stock, room.outbox, { "a" }, clock = { 60_000L }), room.outbox, server.sender())

    @After
    fun tearDown() = room.close()

    @Test
    fun `an accept that dies before its followers move is sent again with its key, not held as a conflict`() = runBlocking {
        room.outbox.enqueue("a", edit, 1, "k1")
        room.outbox.enqueue("a", edit.copy(change = QuantityChange(5)), 2, "k2")
        room.failing("UPDATE")

        assertTrue("the run dies in the rebase", runCatching { started().send() }.isFailure)
        room.healed()

        assertEquals(ReconcileOutcome.DONE, started().send())
        assertEquals(listOf("k1", "k2"), server.applied)
        assertEquals(emptyList<Any>(), room.outbox.held("a").first())
        assertEquals(0, room.outbox.count("a").first())
    }

    @Test
    fun `a conflict that dies before it leaves the outbox is held once, never held and queued`() = runBlocking {
        server.version = 2
        room.outbox.enqueue("a", edit, 1, "k1")
        room.failing("DELETE")

        assertTrue("the run dies removing the item", runCatching { started().send() }.isFailure)
        room.healed()

        assertEquals(ReconcileOutcome.DONE, started().send())
        assertEquals(listOf(edit), room.outbox.held("a").first().map { it.editing })
        assertEquals(0, room.outbox.count("a").first())
    }

    /** Otherwise the refused quantity stays in the list, and the server keeps answering „unchanged“ to its old tags. */
    @Test
    fun `a refusal that dies before its list forgets the tags is sent again`() = runBlocking {
        val store = testOfflineStore(room.stock, room.outbox, { "a" }, clock = { 60_000L })
        store.adopt(Slots.MANUAL_PARTS, listOf(ManualPartView(partNumber = "3001", colorId = 5, version = "v1")), "a", tags = listOf("t"))
        room.outbox.enqueue("a", edit, 1, "k1")
        server.refuses = true
        room.failing("DELETE", "stock_tag")

        assertTrue("the run dies forgetting the tags", runCatching { started().send() }.isFailure)
        room.healed()
        assertEquals("nothing half done", 1, room.outbox.count("a").first())

        assertEquals(ReconcileOutcome.DONE, started().send())
        assertEquals(0, room.outbox.count("a").first())
        assertNull("the next refresh fetches the list whole", store.tags.of(Slots.MANUAL_PARTS, "a"))
    }

    @Test
    fun `a set created by a run that died before its tile was swapped is adopted after the restart`() = runBlocking {
        room.outbox.enqueue("a", Editing.RecordSet(EntryRequest(setNumber = "7820")), 1, "s")
        server.deadOnAdopt = true

        assertTrue("the run dies fetching the tile", runCatching { started().send() }.isFailure)
        server.deadOnAdopt = false

        assertEquals(ReconcileOutcome.DONE, started().send())
        assertEquals("sent once", listOf("s"), server.applied)
        assertEquals(listOf(CreatedSet("s", "7820", "7820-1")), server.adopted)
        assertEquals("forgotten once adopted", emptyList<CreatedSet>(), room.outbox.createdSets("a"))
    }

    /** One entry under If-Match, answers stored per Idempotency-Key, a created set gets the suffix "-1". */
    private class FakeServer {
        var version = 1
        var deadOnAdopt = false
        var refuses = false
        val applied = mutableListOf<String>()
        val adopted = mutableListOf<CreatedSet>()
        private val replies = mutableMapOf<String, SendOutcome>()

        fun sender(): EditingSender = object : EditingSender {
            override suspend fun send(b: Editing, key: String): SendOutcome = replies.getOrPut(key) { answer(b, key) }

            override suspend fun adopt(set: CreatedSet, area: String) {
                check(!deadOnAdopt) { "dead" }
                adopted += set
            }
        }

        private fun answer(b: Editing, key: String): SendOutcome = when {
            refuses -> SendOutcome.Rejected("nein", 422)
            b is Editing.RecordSet -> SendOutcome.Accepted(createdSet = "${b.request.setNumber}-1").also { applied += key }
            b.base != null && b.base != "v$version" -> SendOutcome.Conflict(null)
            else -> {
                version++
                applied += key
                SendOutcome.Accepted(version = "v$version")
            }
        }
    }
}
