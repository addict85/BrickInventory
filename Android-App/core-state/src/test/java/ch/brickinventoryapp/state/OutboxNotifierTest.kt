package ch.brickinventoryapp.state

import ch.brickinventoryapp.data.message.MessageQueue
import ch.brickinventoryapp.dataapi.stock.OutboxState.DiscardedChange
import ch.brickinventoryapp.dataapi.stock.ReconcileEvent
import ch.brickinventoryapp.dataremote.testing.FakeApi
import ch.brickinventoryapp.dataremote.testing.TestStore
import ch.brickinventoryapp.datasync.testing.testStockReconciliation
import ch.brickinventoryapp.model.local.StockKind
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.testing.OutboxStateFake
import ch.brickinventoryapp.state.ui.DefaultOutboxNotifier
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * The outbox is visible: count and hint as soon as something has been stored
 * offline; the affected lists' server state into the store once something
 * was sent; a message with a reason if the server rejected it.
 *
 * Counter-checks:
 *   A  in DefaultOutboxNotifier.launch the hint on a rising count removed → red
 *      “things saved offline are reported …”
 *   B  for MANUAL_PARTS `null` instead of ListKind.PARTS → red “things saved offline are reported …”
 *   C  `e.message` instead of `e.message.ifBlank { … }` → red “things saved offline are reported …”
 *   D  following `signedIn()` left out → red “things saved offline are reported …” (nothing scheduled at start)
 *   E  in DefaultOutboxNotifier.launch the check `started` removed → red “a second start does not follow the outbox twice” (2 instead of 1)
 *   F  in reportDiscarded the check `v.unreadable` removed → red “an item unreadable after the update is reported as such” (not measured, needs the CI)
 *   (B, D and E measured locally with kotlinc)
 *   patch discarded-acknowledged-immediately (reportDiscarded acknowledges right after
 *      show) → red “a discarded item stays until its hint is cleared …”
 *
 *   G  in reportDiscarded `messages.offer(hint)` loop → plain `messages.show(hint)` → red „a full message queue
 *      delays the discarded hints instead of losing them“ (the dropped hint never comes up, the second never)
 *
 * Counter-checks, measured red as patches (patch since removed):
 *   discarded-unreadable-without-reason  an unreadable item is reported like a rejection without reason
 *       → red “an item unreadable after the update is reported as such”
 */
@OptIn(ExperimentalCoroutinesApi::class)
class OutboxNotifierTest {

    @Test
    fun `things saved offline are reported, sent reloads, rejected says why`() = runTest {
        val situation = OutboxStateFake()
        val fake = FakeApi()
        val channel = MessageQueue()
        val notifier = DefaultOutboxNotifier(situation, testStockReconciliation(fake.api, TestStore()), channel)
        notifier.launch(backgroundScope)
        runCurrent()
        assertEquals("what waits from last time is scheduled at start", 1, situation.scheduled)

        situation.number.value = 1
        runCurrent()
        assertEquals(1, notifier.pending.value)
        assertEquals("what was saved offline is reported", Message.Quantity(R.plurals.offline_outbox, 1), channel.message.value)

        situation.reported.emit(ReconcileEvent.Sent(setOf(StockKind.SETS, StockKind.MANUAL_PARTS)))
        runCurrent()
        assertEquals(
            "sent, it fetches the affected lists into the store",
            listOf(1, 1, 0, 0),
            listOf("getSets", "getParts", "getMinifigs", "getWantedList").map { fake.callsOf(it) }
        )

        channel.acknowledge()
        situation.refused.value = listOf(DiscardedChange("k1", "10001-1", "", 404))
        runCurrent()
        assertEquals(
            "without a reason from the server a sentence of our own is shown",
            Message.Resource(R.string.offline_discarded, listOf("10001-1", Message.Resource(R.string.offline_discarded_without_reason))),
            channel.message.value
        )
    }

    @Test
    fun `a discarded item stays until its hint is cleared, then the next one comes`() = runTest {
        val situation = OutboxStateFake()
        val channel = MessageQueue()
        val first = DiscardedChange("k1", "10001-1", "gibt es nicht", 404)
        val second = DiscardedChange("k2", "10002-1", "gibt es auch nicht", 404)
        situation.refused.value = listOf(first, second)
        DefaultOutboxNotifier(situation, testStockReconciliation(FakeApi().api, TestStore()), channel).launch(backgroundScope)
        runCurrent()
        assertEquals(Message.Resource(R.string.offline_discarded, listOf("10001-1", "gibt es nicht")), channel.message.value)
        assertEquals("not seen yet: stays in the store", listOf(first, second), situation.refused.value)
        channel.acknowledge()
        runCurrent()
        assertEquals(Message.Resource(R.string.offline_discarded, listOf("10002-1", "gibt es auch nicht")), channel.message.value)
        assertEquals(listOf(second), situation.refused.value)
    }

    @Test
    fun `a full message queue delays the discarded hints instead of losing them`() = runTest {
        val situation = OutboxStateFake()
        val channel = MessageQueue()
        // One message on screen and five waiting: the queue takes no more.
        repeat(6) { channel.show("Meldung $it") }
        val first = DiscardedChange("k1", "10001-1", "gibt es nicht", 404)
        val second = DiscardedChange("k2", "10002-1", "gibt es auch nicht", 404)
        situation.refused.value = listOf(first, second)
        DefaultOutboxNotifier(situation, testStockReconciliation(FakeApi().api, TestStore()), channel).launch(backgroundScope)
        runCurrent()

        val seen = mutableListOf<Message>()
        repeat(10) {
            channel.message.value?.let { seen += it }
            channel.acknowledge()
            runCurrent()
        }

        val hints = listOf(first, second).map { Message.Resource(R.string.offline_discarded, listOf(it.target, it.message)) }
        assertEquals(hints, seen.filter { it in hints })
        assertEquals("both acknowledged once seen", emptyList<DiscardedChange>(), situation.refused.value)
    }

    @Test
    fun `an item unreadable after the update is reported as such`() = runTest {
        val situation = OutboxStateFake()
        val channel = MessageQueue()
        situation.refused.value = listOf(DiscardedChange("k1", "10001-1", "", null, unreadable = true))
        DefaultOutboxNotifier(situation, testStockReconciliation(FakeApi().api, TestStore()), channel).launch(backgroundScope)
        runCurrent()
        assertEquals(
            "an item unreadable after the update is reported as such",
            Message.Resource(R.string.offline_discarded, listOf("10001-1", Message.Resource(R.string.offline_discarded_unreadable))),
            channel.message.value
        )
    }

    @Test
    fun `a second start does not follow the outbox twice`() = runTest {
        val situation = OutboxStateFake()
        val channel = MessageQueue()
        val notifier = DefaultOutboxNotifier(situation, testStockReconciliation(FakeApi().api, TestStore()), channel)
        notifier.launch(backgroundScope)
        notifier.launch(backgroundScope)
        runCurrent()
        assertEquals("a second start does not follow the outbox twice", 1, situation.scheduled)
        assertEquals(1, situation.number.subscriptionCount.value)
    }
}
