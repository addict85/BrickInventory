package ch.brickinventoryapp.offline

import ch.brickinventoryapp.offline.OfflineStore.Effect
import ch.brickinventoryapp.offline.OfflineStore.FollowUp

/**
 * Which rows of a list an effect can touch, as the prefix their keys share; null: any of them (a renamed place). It may
 * name too many rows, never too few: applying ([LocalApplication], [NonStockApplication]) decides about each.
 */
internal object EditReach {
    /** The set whose row [b] changes: its number is the key. */
    fun set(b: Effect): String? = when (b) {
        is Editing.SetQuantity -> b.setNumber
        is Editing.RecordSet -> b.request.setNumber
        is FollowUp.WantedItemAdopted -> b.request.setNumber
        is FollowUp.SetQuantitySet -> b.setNumber
        is FollowUp.SetLocation -> b.setNumber
        is FollowUp.SetRemoved -> b.setNumber
        is FollowUp.SetMoved -> b.setNumber
        is FollowUp.SetSummary -> b.agg.setNumber
        else -> null
    }.ifNamed()

    /** The rows of the part [b] changes; a new color moves between two of them. */
    fun part(b: Effect): String? = when (b) {
        is Editing.RecordPart -> Slots.manualPartPrefix(b.entry.number, b.entry.colorId)
        is Editing.EditPart -> Slots.manualPartPrefix(b.partNumber, b.colorId)
        is Editing.DeletePart -> Slots.manualPartPrefix(b.partNumber, b.colorId)
        is FollowUp.PartLocation -> Slots.manualPartPrefix(b.partNumber, b.colorId)
        is FollowUp.PartColor -> "${b.partNumber}|"
        else -> null
    }

    fun figure(b: Effect): String? = when (b) {
        is Editing.RecordFigure -> Slots.manualFigurePrefix(b.entry.number)
        is Editing.EditFigure -> Slots.manualFigurePrefix(b.figNumber)
        is Editing.DeleteFigure -> Slots.manualFigurePrefix(b.figNumber)
        is FollowUp.MinifigLocation -> Slots.manualFigurePrefix(b.figNumber)
        else -> null
    }

    /** An empty number has no key range of its own. */
    private fun String?.ifNamed() = this?.ifEmpty { null }

    /** The rows of the set a wish names, in every condition and for every owner. */
    fun wanted(b: Effect): String? = when (b) {
        is Editing.CreateWantedItem -> "${b.request.setNumber}|"
        is Editing.DeleteWantedItem -> "${b.setNumber}|"
        is FollowUp.WantedItemAdopted -> "${b.setNumber}|"
        is FollowUp.WantedItemMoved -> "${b.setNumber}|"
        else -> null
    }

    fun alert(b: Effect): String? = when (b) {
        is FollowUp.AlertSet -> "${b.alert.setNumber}|"
        is FollowUp.AlertRemoved -> "${b.setNumber}|"
        else -> null
    }
}
