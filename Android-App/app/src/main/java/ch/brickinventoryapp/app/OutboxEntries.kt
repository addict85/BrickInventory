package ch.brickinventoryapp.app

import ch.brickinventoryapp.dataapi.stock.Baseline
import ch.brickinventoryapp.uiinventory.outbox.ChangeKind
import ch.brickinventoryapp.uiinventory.outbox.HeldChange
import ch.brickinventoryapp.uiinventory.outbox.WaitingChange

// The list of waiting changes lives in core-ui (uiinventory), which must not know the data layer
// (ModuleEdges.cores); the app is the one place that sees both and translates.

internal fun Baseline.WaitingChange.shown(): WaitingChange = WaitingChange(id, what.shown(), target, created, amount)

internal fun Baseline.HeldChange.shown(): HeldChange = HeldChange(
    id, what.shown(), target, conflict, mine, server, message,
    forbidden = httpCode == HTTP_FORBIDDEN,
    expired = expired,
)

/** The status of a refusal for lack of permission; sending again does not change it. */
private const val HTTP_FORBIDDEN = 403

private fun Baseline.WaitingChange.Kind.shown(): ChangeKind = when (this) {
    Baseline.WaitingChange.Kind.SET_ADDED -> ChangeKind.SET_ADDED
    Baseline.WaitingChange.Kind.SET_QUANTITY -> ChangeKind.SET_QUANTITY
    Baseline.WaitingChange.Kind.SET_MISSING -> ChangeKind.SET_MISSING
    Baseline.WaitingChange.Kind.WANTED_ADDED -> ChangeKind.WANTED_ADDED
    Baseline.WaitingChange.Kind.WANTED_REMOVED -> ChangeKind.WANTED_REMOVED
    Baseline.WaitingChange.Kind.PART_ADDED -> ChangeKind.PART_ADDED
    Baseline.WaitingChange.Kind.PART_CHANGED -> ChangeKind.PART_CHANGED
    Baseline.WaitingChange.Kind.PART_DELETED -> ChangeKind.PART_DELETED
    Baseline.WaitingChange.Kind.FIGURE_ADDED -> ChangeKind.FIGURE_ADDED
    Baseline.WaitingChange.Kind.FIGURE_CHANGED -> ChangeKind.FIGURE_CHANGED
    Baseline.WaitingChange.Kind.FIGURE_DELETED -> ChangeKind.FIGURE_DELETED
}
