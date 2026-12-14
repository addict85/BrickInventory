package ch.brickinventoryapp.data

import ch.brickinventoryapp.data.local.EditingSender
import ch.brickinventoryapp.data.local.Reconcile
import ch.brickinventoryapp.data.local.SendOutcome
import ch.brickinventoryapp.offline.Editing
import ch.brickinventoryapp.offline.HeldItem
import ch.brickinventoryapp.offline.Outbox
import ch.brickinventoryapp.offline.OutboxPlanner
import ch.brickinventoryapp.offline.testing.OutboxStorage
import ch.brickinventoryapp.offline.testing.StorageInventory
import ch.brickinventoryapp.offline.testing.testOfflineStore
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.map

/**
 * Reconcile on the in-memory outbox, without Room, Robolectric or a server, so pitest can run it:
 * the sender answers from a script, the outbox records what the run did to it.
 */
internal class OutboxBench(var area: String? = "a") {
    val storage = OutboxStorage()
    val outbox = RecordingOutbox(storage)
    var planned = 0
    val store = testOfflineStore(StorageInventory(), outbox, { area }, planner = OutboxPlanner { planned++ }, clock = { 1_000L })
    val sender = ScriptedSender()
    val reconcile = Reconcile(store, outbox, sender)

    suspend fun enqueue(editing: Editing, key: String = "k-${editing.target}"): Long =
        storage.enqueue(area!!, editing, 500L, key)

    suspend fun waiting() = storage.all(area!!)
}

/** Answers per target in order; once the list is used up, every further send is accepted, with [versions] by key. */
internal class ScriptedSender : EditingSender {
    val answers = mutableMapOf<String, ArrayDeque<SendOutcome>>()
    val sent = mutableListOf<Pair<String, String>>()
    val settled = mutableListOf<Triple<Editing, SendOutcome.Accepted, String>>()
    val versions = mutableMapOf<String, String>()
    var beforeSend: () -> Unit = {}

    fun answer(target: String, vararg outcomes: SendOutcome) {
        answers.getOrPut(target) { ArrayDeque() }.addAll(outcomes)
    }

    override suspend fun send(b: Editing, key: String): SendOutcome {
        beforeSend()
        sent += b.target to key
        return answers[b.target]?.removeFirstOrNull() ?: SendOutcome.Accepted(version = versions[key])
    }

    override suspend fun settled(b: Editing, accepted: SendOutcome.Accepted, area: String) {
        settled += Triple(b, accepted, area)
    }
}

/** The in-memory outbox plus what OutboxStorage leaves out: held edits, rebases, the clean-up before a run. */
internal class RecordingOutbox(private val storage: OutboxStorage) : Outbox by storage {
    val held = MutableStateFlow<List<Pair<String, HeldItem>>>(emptyList())
    val rebases = mutableListOf<List<String>>()
    var cleaned = mutableListOf<String>()
    private var nextHeld = 100L

    override suspend fun hold(area: String, item: HeldItem) {
        held.value += area to item.copy(id = nextHeld++)
    }

    override fun held(area: String): Flow<List<HeldItem>> = held.map { l -> l.filter { it.first == area }.map { it.second } }

    override suspend fun release(area: String, id: Long): HeldItem? {
        val found = held.value.firstOrNull { it.first == area && it.second.id == id } ?: return null
        held.value -= found
        return found.second
    }

    // Through this class's hold, not the storage's: OutboxStorage keeps no held edits.
    override suspend fun settle(area: String, id: Long, held: HeldItem?, discarded: Outbox.DiscardedItem?) {
        discarded?.let { rememberDiscarded(area, it) }
        held?.let { hold(area, it) }
        remove(id)
    }

    override suspend fun rebase(area: String, entry: String, from: String, to: String) {
        rebases += listOf(area, entry, from, to)
    }

    override suspend fun cleanUnreadable(area: String): Int {
        cleaned += area
        return storage.cleanUnreadable(area)
    }

    fun heldItems() = held.value.map { it.second }
}
