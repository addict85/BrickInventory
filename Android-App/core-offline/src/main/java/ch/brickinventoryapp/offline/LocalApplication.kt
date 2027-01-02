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

    fun sets(list: List<SetView>, b: Effect): List<SetView> = when (b) {
        is Editing.SetQuantity -> list.mapNotNull {
            if (it.setNumber != b.setNumber) {
                it
            } else {
                (it.quantity + b.step).takeIf { m -> m > 0 }?.let { m -> it.copy(quantity = m) }
            }
        }
        is Editing.RecordSet -> recorded(list, b)
        is FollowUp.WantedItemAdopted -> sets(list, Editing.RecordSet(b.request))
        is FollowUp.SetQuantitySet -> list.mapNotNull {
            if (it.setNumber != b.setNumber) it else b.quantity.takeIf { m -> m > 0 }?.let { m -> it.copy(quantity = m) }
        }
        is FollowUp.SetLocation -> list.map { if (it.setNumber == b.setNumber) it.copy(storage = b.location?.ifBlank { null }) else it }
        is FollowUp.SetRemoved -> list.filterNot { it.setNumber == b.setNumber }
        is FollowUp.SetMoved -> list.map { if (it.setNumber == b.setNumber) moved(it, b) else it }
        is FollowUp.SetSummary -> list.map { if (it.setNumber == b.agg.setNumber) summarized(it, b) else it }
        is FollowUp.LocationRenamed -> list.map { if (b.names(it.storage)) it.copy(storage = b.newValue.name) else it }
        is Editing.SetMissing, is Editing.CreateWantedItem, is Editing.DeleteWantedItem, is Editing.RecordPart,
        is Editing.EditPart, is Editing.DeletePart, is Editing.RecordFigure, is Editing.EditFigure,
        is Editing.DeleteFigure, is FollowUp.WantedItemMoved, is FollowUp.PartLocation, is FollowUp.PartColor,
        is FollowUp.MinifigLocation, is FollowUp.LocationCreated, is FollowUp.LocationDeleted, is FollowUp.LocationDefault,
        is FollowUp.AlertSet, is FollowUp.AlertRemoved -> list
    }

    private fun recorded(list: List<SetView>, b: Editing.RecordSet): List<SetView> {
        val a = b.request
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
            avgPurchasePrice = agg.averagePurchasePrice
        )
    }

    /** The name of the new owner is known only to the next sync; until then the number without a name. */
    private fun moved(s: SetView, b: FollowUp.SetMoved): SetView {
        if (s.owners.isEmpty()) return s
        val without = if (b.all) s.owners.filterNot { it.id == b.from } else s.owners
        return s.copy(owners = if (without.any { it.id == b.to }) without else without + AccountView(id = b.to))
    }

    fun manualParts(list: List<ManualPartView>, b: Effect): List<ManualPartView> = when (b) {
        is Editing.RecordPart -> partRecorded(list, b)
        is Editing.EditPart -> list.map {
            if (it.partNumber == b.partNumber && it.colorId == b.colorId && (b.owner == null || it.userId == b.owner)) {
                it.copy(quantity = newQuantity(it.quantity, b.change))
            } else {
                it
            }
        }
        is Editing.DeletePart -> list.filterNot {
            it.partNumber == b.partNumber && it.colorId == b.colorId && (b.owner == null || it.userId == b.owner)
        }
        is FollowUp.PartLocation -> list.map {
            if (it.partNumber == b.partNumber && it.colorId == b.colorId) {
                it.copy(storage = b.location?.ifBlank { null }, version = null)
            } else {
                it
            }
        }
        is FollowUp.PartColor -> recolored(list, b)
        is FollowUp.LocationRenamed -> list.map {
            if (b.names(it.storage)) it.copy(storage = b.newValue.name, version = null) else it
        }
        is Editing.SetQuantity, is Editing.SetMissing, is Editing.RecordSet, is Editing.CreateWantedItem,
        is Editing.DeleteWantedItem, is Editing.RecordFigure, is Editing.EditFigure,
        is Editing.DeleteFigure, is FollowUp.SetQuantitySet, is FollowUp.SetLocation, is FollowUp.SetRemoved,
        is FollowUp.SetMoved, is FollowUp.SetSummary, is FollowUp.WantedItemMoved,
        is FollowUp.WantedItemAdopted, is FollowUp.MinifigLocation, is FollowUp.LocationCreated,
        is FollowUp.LocationDeleted, is FollowUp.LocationDefault, is FollowUp.AlertSet, is FollowUp.AlertRemoved -> list
    }

    private fun partRecorded(list: List<ManualPartView>, b: Editing.RecordPart): List<ManualPartView> {
        val a = b.entry
        // One row only: in the household another account may hold the same part, and its count does not change.
        val held = list.firstOrNull { it.partNumber == a.number && it.colorId == a.colorId && (a.owner == null || it.userId == a.owner) }
        if (held == null) {
            return listOf(
                ManualPartView(
                    partNumber = a.number, colorId = a.colorId, colorName = a.colorName,
                    colorHex = a.colorHex, quantity = a.quantity, unitPrice = a.unitPrice, condition = a.condition,
                    userId = a.owner, storage = a.storageLocation
                )
            ) + list
        }
        return list.map { if (it === held) it.copy(quantity = it.quantity + a.quantity, version = null) else it }
    }

    private fun recolored(list: List<ManualPartView>, b: FollowUp.PartColor): List<ManualPartView> {
        fun meant(p: ManualPartView, color: Int) =
            p.partNumber == b.partNumber && p.colorId == color && (b.owner == null || p.userId == b.owner)
        val old = list.firstOrNull { meant(it, b.colorId) } ?: return list
        val target = list.firstOrNull { meant(it, b.newColor) }
        if (target != null) {
            return list.filterNot { it === old }.map {
                if (it === target) {
                    it.copy(quantity = it.quantity + old.quantity, version = null)
                } else {
                    it
                }
            }
        }
        return list.map {
            if (it === old) it.copy(colorId = b.newColor, colorName = b.colorName, colorHex = b.colorHex, version = null) else it
        }
    }

    fun manualMinifigs(list: List<ManualMinifigView>, b: Effect): List<ManualMinifigView> = when (b) {
        is Editing.RecordFigure -> {
            val a = b.entry
            val held = list.firstOrNull { it.figNumber == a.number && (a.owner == null || it.userId == a.owner) }
            if (held != null) {
                list.map { if (it === held) it.copy(quantity = it.quantity + a.quantity, version = null) else it }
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
                it.copy(quantity = newQuantity(it.quantity, b.change))
            } else {
                it
            }
        }
        is Editing.DeleteFigure -> list.filterNot {
            it.figNumber == b.figNumber && (b.owner == null || it.userId == b.owner)
        }
        is FollowUp.MinifigLocation -> list.map {
            if (it.figNumber == b.figNumber) it.copy(storage = b.location?.ifBlank { null }, version = null) else it
        }
        is FollowUp.LocationRenamed -> list.map {
            if (b.names(it.storage)) it.copy(storage = b.newValue.name, version = null) else it
        }
        is Editing.SetQuantity, is Editing.SetMissing, is Editing.RecordSet, is Editing.CreateWantedItem,
        is Editing.DeleteWantedItem, is Editing.RecordPart, is Editing.EditPart,
        is Editing.DeletePart, is FollowUp.SetQuantitySet, is FollowUp.SetLocation, is FollowUp.SetRemoved,
        is FollowUp.SetMoved, is FollowUp.SetSummary, is FollowUp.WantedItemMoved,
        is FollowUp.WantedItemAdopted, is FollowUp.PartLocation, is FollowUp.PartColor, is FollowUp.LocationCreated,
        is FollowUp.LocationDeleted, is FollowUp.LocationDefault, is FollowUp.AlertSet, is FollowUp.AlertRemoved -> list
    }

    /**
     * With a step the change counts on top of what the list shows now — even
     * if a newer server response lies underneath. Without a step the quantity applies.
     */
    private fun newQuantity(previous: Int, a: QuantityChange) =
        a.step?.let { previous + it } ?: a.quantity

    private fun FollowUp.LocationRenamed.names(location: String?) = old.isNotBlank() && location == old
}
