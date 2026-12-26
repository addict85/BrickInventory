package ch.brickinventoryapp.datasync

import ch.brickinventoryapp.data.repository.SendOutcome
import ch.brickinventoryapp.model.local.StockKind
import ch.brickinventoryapp.offline.OfflineStore
import ch.brickinventoryapp.offline.OutboxItem

/** Edits of one entry keep their order; edits of different entries may pass one that waits. */
internal fun OutboxItem.orderKey(): String = "${editing.kind.name}/${editing.target}"

/** [p] left the outbox unaccepted: its list still carries the edit, so it is fetched whole, not „unchanged“. */
internal suspend fun OfflineStore.unconfirmed(area: String, p: OutboxItem, affected: MutableSet<StockKind>) {
    tags.forget(p.editing.kind, area)
    affected += p.editing.kind
}

/** What one send run remembers between its requests. */
internal class RunState(val counted: Boolean) {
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
