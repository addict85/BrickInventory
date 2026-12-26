package ch.brickinventoryapp.app

import ch.brickinventoryapp.dataapi.stock.OutboxState
import ch.brickinventoryapp.uiinventory.outbox.ChangeKind
import ch.brickinventoryapp.uiinventory.outbox.HeldChange
import ch.brickinventoryapp.uiinventory.outbox.WaitingChange

// The list of waiting changes lives in core-ui (uiinventory), which must not know the data layer
// (ModuleEdges.cores); the app is the one place that sees both and translates.

internal fun OutboxState.WaitingChange.shown(): WaitingChange = WaitingChange(id, what.shown(), target, created, amount)

internal fun OutboxState.HeldChange.shown(): HeldChange = HeldChange(
    id, what.shown(), target, conflict, mine, server, message,
    forbidden = httpCode == HTTP_FORBIDDEN,
    expired = expired,
)

/** The status of a refusal for lack of permission; sending again does not change it. */
private const val HTTP_FORBIDDEN = 403

private fun OutboxState.WaitingChange.Kind.shown(): ChangeKind = when (this) {
    OutboxState.WaitingChange.Kind.SET_ADDED -> ChangeKind.SET_ADDED
    OutboxState.WaitingChange.Kind.SET_QUANTITY -> ChangeKind.SET_QUANTITY
    OutboxState.WaitingChange.Kind.SET_MISSING -> ChangeKind.SET_MISSING
    OutboxState.WaitingChange.Kind.WANTED_ADDED -> ChangeKind.WANTED_ADDED
    OutboxState.WaitingChange.Kind.WANTED_REMOVED -> ChangeKind.WANTED_REMOVED
    OutboxState.WaitingChange.Kind.PART_ADDED -> ChangeKind.PART_ADDED
    OutboxState.WaitingChange.Kind.PART_CHANGED -> ChangeKind.PART_CHANGED
    OutboxState.WaitingChange.Kind.PART_DELETED -> ChangeKind.PART_DELETED
    OutboxState.WaitingChange.Kind.FIGURE_ADDED -> ChangeKind.FIGURE_ADDED
    OutboxState.WaitingChange.Kind.FIGURE_CHANGED -> ChangeKind.FIGURE_CHANGED
    OutboxState.WaitingChange.Kind.FIGURE_DELETED -> ChangeKind.FIGURE_DELETED
}
