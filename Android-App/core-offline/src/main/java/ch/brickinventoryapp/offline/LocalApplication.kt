package ch.brickinventoryapp.offline

import ch.brickinventoryapp.model.domain.AccountView
import ch.brickinventoryapp.model.domain.ManualMinifigView
import ch.brickinventoryapp.model.domain.ManualPartView
import ch.brickinventoryapp.model.domain.QuantityChange
import ch.brickinventoryapp.model.domain.SetView
import ch.brickinventoryapp.offline.OfflineStore.Effect
import ch.brickinventoryapp.offline.OfflineStore.FollowUp

/**
 * How an edit changes the local stock lists (sets, parts, figures) before the server has seen
 * it; the lists beside the stock follow [NonStockApplication]. Deliberately simple: what the server calculates for it (prices, names) comes with
 * the next sync; until then what counts is that quantity and entry are visible.
 */
internal object LocalApplication {
    /** The set whose row [b] changes: its number is the key. */
    fun setReach(b: Effect): String? = when (b) {
        is Editing.SetQuantity -> b.setNumber
        is Editing.RecordSet -> b.wish.setNumber
        is FollowUp.WantedItemAdopted -> b.wish.setNumber
        is FollowUp.SetQuantitySet -> b.setNumber
        is FollowUp.SetLocation -> b.setNumber
        is FollowUp.SetRemoved -> b.setNumber
        is FollowUp.SetMoved -> b.setNumber
        is FollowUp.SetSummary -> b.agg.setNumber
        else -> null
    }.ifNamed()

    /** The rows of the part [b] changes; a new color moves between two of them. */
    fun partReach(b: Effect): String? = when (b) {
        is Editing.RecordPart -> Slots.manualPartPrefix(b.entry.number, b.entry.colorId)
        is Editing.EditPart -> Slots.manualPartPrefix(b.partNumber, b.colorId)
        is Editing.DeletePart -> Slots.manualPartPrefix(b.partNumber, b.colorId)
        is FollowUp.PartLocation -> Slots.manualPartPrefix(b.partNumber, b.colorId)
        is FollowUp.PartColor -> "${b.partNumber}|"
        else -> null
    }

    fun figureReach(b: Effect): String? = when (b) {
        is Editing.RecordFigure -> Slots.manualFigurePrefix(b.entry.number)
        is Editing.EditFigure -> Slots.manualFigurePrefix(b.figNumber)
        is Editing.DeleteFigure -> Slots.manualFigurePrefix(b.figNumber)
        is FollowUp.MinifigLocation -> Slots.manualFigurePrefix(b.figNumber)
        else -> null
    }

    /** An empty number has no key range of its own. */
    private fun String?.ifNamed() = this?.ifEmpty { null }

    fun sets(list: List<SetView>, b: Effect): List<SetView> = when (b) {
        is Editing.SetQuantity -> list.mapNotNull {
            if (it.setNumber != b.setNumber) {
                it
            } else {
                (it.quantity + b.step).takeIf { m -> m > 0 }?.let { m -> it.copy(quantity = m) }
            }
        }
        is Editing.RecordSet -> recorded(list, b)
        is FollowUp.WantedItemAdopted -> sets(list, Editing.RecordSet(b.wish))
        is FollowUp.SetQuantitySet -> list.mapNotNull {
            if (it.setNumber != b.setNumber) it else b.quantity.takeIf { m -> m > 0 }?.let { m -> it.copy(quantity = m) }
        }
        is FollowUp.SetLocation -> list.map { if (it.setNumber == b.setNumber) it.copy(storage = b.location?.ifBlank { null }) else it }
        is FollowUp.SetRemoved -> list.filterNot { it.setNumber == b.setNumber }
        is FollowUp.SetMoved -> list.map { if (it.setNumber == b.setNumber) moved(it, b) else it }
        is FollowUp.SetSummary -> list.map { if (it.setNumber == b.agg.setNumber) summarized(it, b) else it }
        is FollowUp.LocationRenamed -> list.map {
            if (b.old.isNotBlank() && it.storage == b.old) {
                it.copy(
                    storage = b.newValue.name
                )
            } else {
                it
            }
        }
        is Editing.CreateWantedItem, is Editing.DeleteWantedItem, is Editing.RecordPart,
        is Editing.EditPart, is Editing.DeletePart, is Editing.RecordFigure, is Editing.EditFigure,
        is Editing.DeleteFigure, is FollowUp.WantedItemMoved, is FollowUp.PartLocation, is FollowUp.PartColor,
        is FollowUp.MinifigLocation, is FollowUp.LocationCreated, is FollowUp.LocationDeleted, is FollowUp.LocationDefault,
        is FollowUp.AlarmSet, is FollowUp.AlarmRemoved -> list
    }

    private fun recorded(list: List<SetView>, b: Editing.RecordSet): List<SetView> {
        val a = b.wish
        if (list.none { it.setNumber == a.setNumber }) {
            val added = SetView(setNumber = a.setNumber, quantity = a.quantity, condition = a.condition, storage = a.storageLocation)
            return listOf(added) + list
        }
        return list.map { if (it.setNumber == a.setNumber) it.copy(quantity = it.quantity + a.quantity) else it }
    }

    /** The summary is complete: a price null means „none recorded“, not „unknown“;
     * otherwise the stored one would still apply after deleting the last purchase. */
    private fun summarized(s: SetView, b: FollowUp.SetSummary): SetView {
        val agg = b.agg
        return s.copy(
            condition = agg.condition,
            conditions = agg.states,
            usedCount = agg.used,
            maxPurchasePrice = agg.highestPurchasePrice,
            avgPurchasePrice = agg.purchasePriceCut
        )
    }

    /** The name of the new owner is known only to the next sync; until then the number without a name. */
    private fun moved(s: SetView, b: FollowUp.SetMoved): SetView {
        if (s.owners.isEmpty()) return s
        val without = if (b.all) s.owners.filterNot { it.id == b.of } else s.owners
        return s.copy(owners = if (without.any { it.id == b.too }) without else without + AccountView(id = b.too))
    }

    fun manualParts(list: List<ManualPartView>, b: Effect): List<ManualPartView> = when (b) {
        is Editing.RecordPart -> partRecorded(list, b)
        is Editing.EditPart -> list.map {
            if (it.partNumber == b.partNumber && it.colorId == b.colorId && (b.owner == null || it.userId == b.owner)) {
                it.copy(quantity = newQuantity(it.quantity, b.change), unitPrice = b.change.unitPrice ?: it.unitPrice)
            } else {
                it
            }
        }
        is Editing.DeletePart -> list.filterNot {
            it.partNumber == b.partNumber && it.colorId == b.colorId && (b.owner == null || it.userId == b.owner)
        }
        is FollowUp.PartLocation -> list.map {
            if (it.partNumber == b.partNumber && it.colorId == b.colorId) it.copy(storage = b.location?.ifBlank { null }) else it
        }
        is FollowUp.PartColor -> recolored(list, b)
        is FollowUp.LocationRenamed -> list.map {
            if (b.old.isNotBlank() && it.storage == b.old) {
                it.copy(
                    storage = b.newValue.name
                )
            } else {
                it
            }
        }
        is Editing.SetQuantity, is Editing.RecordSet, is Editing.CreateWantedItem,
        is Editing.DeleteWantedItem, is Editing.RecordFigure, is Editing.EditFigure,
        is Editing.DeleteFigure, is FollowUp.SetQuantitySet, is FollowUp.SetLocation, is FollowUp.SetRemoved,
        is FollowUp.SetMoved, is FollowUp.SetSummary, is FollowUp.WantedItemMoved,
        is FollowUp.WantedItemAdopted, is FollowUp.MinifigLocation, is FollowUp.LocationCreated,
        is FollowUp.LocationDeleted, is FollowUp.LocationDefault, is FollowUp.AlarmSet, is FollowUp.AlarmRemoved -> list
    }

    private fun partRecorded(list: List<ManualPartView>, b: Editing.RecordPart): List<ManualPartView> {
        val a = b.entry
        fun equal(p: ManualPartView) = p.partNumber == a.number && p.colorId == a.colorId
        if (list.none(::equal)) {
            return listOf(
                ManualPartView(
                    partNumber = a.number, colorId = a.colorId, colorName = a.colorName,
                    colorHex = a.colorHex, quantity = a.quantity, unitPrice = a.unitPrice, condition = a.condition,
                    userId = a.owner, storage = a.storageLocation
                )
            ) + list
        }
        return list.map { if (equal(it)) it.copy(quantity = it.quantity + a.quantity) else it }
    }

    private fun recolored(list: List<ManualPartView>, b: FollowUp.PartColor): List<ManualPartView> {
        fun meant(p: ManualPartView, color: Int) =
            p.partNumber == b.partNumber && p.colorId == color && (b.owner == null || p.userId == b.owner)
        val old = list.firstOrNull { meant(it, b.colorId) } ?: return list
        val target = list.firstOrNull { meant(it, b.newColor) }
        if (target != null) {
            return list.filterNot { it === old }.map {
                if (it === target) {
                    it.copy(
                        quantity = it.quantity + old.quantity
                    )
                } else {
                    it
                }
            }
        }
        return list.map { if (it === old) it.copy(colorId = b.newColor, colorName = b.colorName, colorHex = b.colorHex) else it }
    }

    fun manualMinifigs(list: List<ManualMinifigView>, b: Effect): List<ManualMinifigView> = when (b) {
        is Editing.RecordFigure -> {
            val a = b.entry
            if (list.any { it.figNumber == a.number }) {
                list.map { if (it.figNumber == a.number) it.copy(quantity = it.quantity + a.quantity) else it }
            } else {
                listOf(
                    ManualMinifigView(
                        figNumber = a.number, blFigNumber = a.blNumber, quantity = a.quantity,
                        unitPrice = a.unitPrice, condition = a.condition, userId = a.owner, storage = a.storageLocation
                    )
                ) + list
            }
        }
        is Editing.EditFigure -> list.map {
            if (it.figNumber == b.figNumber && (b.owner == null || it.userId == b.owner)) {
                it.copy(quantity = newQuantity(it.quantity, b.change), unitPrice = b.change.unitPrice ?: it.unitPrice)
            } else {
                it
            }
        }
        is Editing.DeleteFigure -> list.filterNot {
            it.figNumber == b.figNumber && (b.owner == null || it.userId == b.owner)
        }
        is FollowUp.MinifigLocation -> list.map { if (it.figNumber == b.figNumber) it.copy(storage = b.location?.ifBlank { null }) else it }
        is FollowUp.LocationRenamed -> list.map {
            if (b.old.isNotBlank() && it.storage == b.old) {
                it.copy(
                    storage = b.newValue.name
                )
            } else {
                it
            }
        }
        is Editing.SetQuantity, is Editing.RecordSet, is Editing.CreateWantedItem,
        is Editing.DeleteWantedItem, is Editing.RecordPart, is Editing.EditPart,
        is Editing.DeletePart, is FollowUp.SetQuantitySet, is FollowUp.SetLocation, is FollowUp.SetRemoved,
        is FollowUp.SetMoved, is FollowUp.SetSummary, is FollowUp.WantedItemMoved,
        is FollowUp.WantedItemAdopted, is FollowUp.PartLocation, is FollowUp.PartColor, is FollowUp.LocationCreated,
        is FollowUp.LocationDeleted, is FollowUp.LocationDefault, is FollowUp.AlarmSet, is FollowUp.AlarmRemoved -> list
    }

    /**
     * With a step the change counts on top of what the list shows now — even
     * if a newer server response lies underneath. Without a step the quantity applies.
     */
    private fun newQuantity(previous: Int, a: QuantityChange) =
        a.step?.let { previous + it } ?: a.quantity
}
