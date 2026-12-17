package ch.brickinventoryapp.data

import ch.brickinventoryapp.data.local.Reconcile
import ch.brickinventoryapp.data.local.ReconcileOutcome
import ch.brickinventoryapp.offline.Editing
import ch.brickinventoryapp.offline.testing.OutboxStorage
import ch.brickinventoryapp.offline.testing.StorageInventory
import ch.brickinventoryapp.offline.testing.testOfflineStore
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.TimeUnit

/**
 * The outbox measures an item's age, not its attempts: a locked device retries without counting, and the server forgets
 * the Idempotency-Key after keyExpiryHours (shared/idempotency.json) all the same. An older item is held, not sent.
 *
 * Counter-checks (each made by hand, the named test turned red):
 *   jobRun without the tooOld() check → "an item past the key's life is held, not sent" (73 h item sent)
 *   tooOld() comparing with `>` against the full keyExpiryHours → "the window ends hours before the key does"
 *   RoomStores/HeldItem without `expired` → "an item past the key's life …" (held.expired false)
 */
class OutboxKeyExpiryTest {

    private var now = 0L
    private val storage = OutboxStorage()
    private val store = testOfflineStore(StorageInventory(), storage, { "a" }, clock = { now })
    private val sender = ScriptedSender()
    private val reconcile = Reconcile(store, storage, sender)

    private fun hours(h: Long) = TimeUnit.HOURS.toMillis(h)

    @Test
    fun `an item past the key's life is held, not sent`() = runBlocking {
        storage.enqueue("a", Editing.SetQuantity("10305-1", 1), 0L, "old")
        storage.enqueue("a", Editing.SetQuantity("21330-1", 2), hours(72), "fresh")
        now = hours(73)

        assertEquals(ReconcileOutcome.DONE, reconcile.send())

        assertEquals("only the fresh item went out", listOf("21330-1" to "fresh"), sender.sent)
        val held = reconcile.held().first()
        assertEquals(listOf("10305-1"), held.map { it.target })
        assertTrue("held as too old, not as a refusal", held.single().expired)
        assertEquals(0, storage.all("a").size)
    }

    @Test
    fun `the window ends hours before the key does`() = runBlocking {
        storage.enqueue("a", Editing.SetQuantity("10305-1", 1), 0L, "k")
        now = Reconcile.SEND_WINDOW_MS - 1
        reconcile.send()
        assertEquals("inside the window it goes out", listOf("10305-1" to "k"), sender.sent)

        storage.enqueue("a", Editing.SetQuantity("21330-1", 1), 0L, "k2")
        now = Reconcile.SEND_WINDOW_MS
        reconcile.send()
        assertEquals("at the window's end it is held", 1, sender.sent.size)
        assertTrue(Reconcile.SEND_WINDOW_MS < hours(72))
    }

    @Test
    fun `retrying a held old item sends it as a new edit under a new key`() = runBlocking {
        storage.enqueue("a", Editing.SetQuantity("10305-1", 1), 0L, "old")
        now = hours(73)
        reconcile.send()
        val id = reconcile.held().first().single().id

        assertTrue(reconcile.resend(id))
        val queued = storage.all("a").single()
        assertNotEquals("a new key, the server forgot the old one", "old", queued.key)
        assertEquals("dated now, so the window starts again", now, queued.created)

        reconcile.send()
        assertEquals(listOf("10305-1" to queued.key), sender.sent)
    }
}
