package ch.brickinventoryapp.datasync

import ch.brickinventoryapp.data.repository.SendOutcome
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

    /** Runs when the run takes the session it sends under. */
    var onSession: () -> Unit = {}

    override fun forThisSession(): EditingSender = also { onSession() }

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

    /** With [batching] the heads go out together, recorded per request; without, the server has no batch route. */
    var batching = false
    val batches = mutableListOf<List<String>>()

    /** How often a batch was asked for, answered or not. */
    var batchAsked = 0

    override suspend fun sendBatch(items: List<Pair<Editing, String>>): List<SendOutcome>? {
        batchAsked++
        if (!batching) return null
        batches += items.map { it.first.target }
        return items.map { (e, key) -> send(e, key) }
    }

    /** Whether an accepted edit's row is brought up to date (no reload); recorded per target. */
    var adoptsRows = false
    val adoptedRows = mutableListOf<String>()

    override suspend fun adoptAccepted(b: Editing, accepted: SendOutcome.Accepted, area: String): Boolean {
        if (adoptsRows) adoptedRows += b.target
        return adoptsRows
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
