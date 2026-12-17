package ch.brickinventoryapp.data

import ch.brickinventoryapp.data.local.EditingSender
import ch.brickinventoryapp.data.local.Reconcile
import ch.brickinventoryapp.data.local.SendOutcome
import ch.brickinventoryapp.offline.CreatedSet
import ch.brickinventoryapp.offline.Editing
import ch.brickinventoryapp.offline.Outbox
import ch.brickinventoryapp.offline.OutboxPlanner
import ch.brickinventoryapp.offline.Rebase
import ch.brickinventoryapp.offline.testing.OutboxStorage
import ch.brickinventoryapp.offline.testing.StorageInventory
import ch.brickinventoryapp.offline.testing.testOfflineStore
import kotlinx.coroutines.flow.first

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
    val adopted = mutableListOf<Pair<CreatedSet, String>>()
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

    override suspend fun adopt(set: CreatedSet, area: String) {
        adopted += set to area
    }
}

/** A sender that only answers; tests of created sets take [ScriptedSender], which records them. */
internal fun answering(answer: suspend (Editing, String) -> SendOutcome): EditingSender = object : EditingSender {
    override suspend fun send(b: Editing, key: String): SendOutcome = answer(b, key)

    override suspend fun adopt(set: CreatedSet, area: String) = Unit
}

/** The in-memory outbox, recording the rebases and the clean-up before a run. */
internal class RecordingOutbox(private val storage: OutboxStorage) : Outbox by storage {
    val rebases = mutableListOf<List<String>>()
    var cleaned = mutableListOf<String>()

    override suspend fun accept(area: String, id: Long, follow: Rebase?, created: CreatedSet?) {
        follow?.let { rebases += listOf(area, it.entry, it.from, it.to) }
        storage.accept(area, id, follow, created)
    }

    override suspend fun cleanUnreadable(area: String): Int {
        cleaned += area
        return storage.cleanUnreadable(area)
    }

    suspend fun heldItems() = storage.held("a").first()
}
