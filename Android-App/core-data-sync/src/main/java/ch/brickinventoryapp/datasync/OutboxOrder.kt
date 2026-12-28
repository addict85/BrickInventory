package ch.brickinventoryapp.datasync

import ch.brickinventoryapp.data.repository.SendOutcome
import ch.brickinventoryapp.model.local.StockKind
import ch.brickinventoryapp.offline.Editing
import ch.brickinventoryapp.offline.OfflineStore
import ch.brickinventoryapp.offline.OutboxItem

/** Edits of one entry keep their order; edits of different entries may pass one that waits. */
internal fun OutboxItem.orderKey(): String = "${editing.kind.name}/${editing.target}"

/** [p] left the outbox unaccepted: its list still carries the edit, so it is fetched whole, not „unchanged“. */
internal suspend fun OfflineStore.unconfirmed(area: String, p: OutboxItem, affected: MutableSet<StockKind>) {
    if (!p.editing.inList) return
    tags.forget(p.editing.kind, area)
    affected += p.editing.kind
}

/**
 * The first of these that fit into one batch. The server reads a body of at most 256 KB as a whole, and lists of
 * missing parts are the only long items: beyond [MAX_ROWS] rows the next one waits for the following request.
 */
internal fun List<OutboxItem>.inOneBatch(): List<OutboxItem> {
    var rows = 0
    return take(Reconcile.MAX_BATCH).takeWhile { p ->
        rows += (p.editing as? Editing.SetMissing)?.missing?.let { it.parts.size + it.minifigs.size } ?: 0
        p === first() || rows <= MAX_ROWS
    }
}

/** About 60 bytes each: with the other items well below the limit. */
private const val MAX_ROWS = 2000

/** What one send run remembers between its requests. */
internal class RunState(val counted: Boolean, var sender: EditingSender) {
    /** Entries whose first item got „later“: their items wait for the next run. */
    val blocked = mutableSetOf<String>()

    /** False once the server showed it has no batch route. */
    var batch = true
    private var laterInARow = 0

    /** Every answer „later“ in a row, or a whole batch: the network or the server is down, not one entry. */
    fun goesOn(answers: List<SendOutcome>, batched: Boolean): Boolean {
        val allLater = answers.all { it == SendOutcome.Later }
        laterInARow = if (allLater) laterInARow + answers.size else 0
        return !(batched && allLater) && laterInARow < Reconcile.STOP_AFTER_LATER
    }
}
