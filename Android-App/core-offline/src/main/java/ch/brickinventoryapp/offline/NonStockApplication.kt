package ch.brickinventoryapp.offline

import ch.brickinventoryapp.model.domain.PriceAlertView
import ch.brickinventoryapp.model.domain.StockLocationView
import ch.brickinventoryapp.model.domain.WantedItemView
import ch.brickinventoryapp.offline.OfflineStore.Effect
import ch.brickinventoryapp.offline.OfflineStore.FollowUp

/**
 * How an edit changes the lists beside the stock — wanted list, price alerts, storage
 * locations — before the server has seen it. Apart from [LocalApplication] because none of
 * these counts quantities; they only add, move and remove entries.
 */
internal object NonStockApplication {
    /** The rows of the set a wish names, in every condition and for every owner. */
    fun wantedReach(b: Effect): String? = when (b) {
        is Editing.CreateWantedItem -> "${b.wish.setNumber}|"
        is Editing.DeleteWantedItem -> "${b.setNumber}|"
        is FollowUp.WantedItemAdopted -> "${b.setNumber}|"
        is FollowUp.WantedItemMoved -> "${b.setNumber}|"
        else -> null
    }

    fun alarmReach(b: Effect): String? = when (b) {
        is FollowUp.AlarmSet -> "${b.alarm.setNumber}|"
        is FollowUp.AlarmRemoved -> "${b.setNumber}|"
        else -> null
    }

    fun wantedList(list: List<WantedItemView>, b: Effect): List<WantedItemView> = when (b) {
        is Editing.CreateWantedItem -> {
            val a = b.wish
            val newValue = WantedItemView(setNumber = a.setNumber, condition = a.condition, userId = a.owner ?: 0)
            if (list.any { rememberKey(it) == rememberKey(newValue) }) list else listOf(newValue) + list
        }
        is Editing.DeleteWantedItem -> list.filterNot {
            it.setNumber == b.setNumber && it.condition == b.condition && (b.owner == null || it.userId == b.owner)
        }
        is FollowUp.WantedItemAdopted -> wantedList(list, Editing.DeleteWantedItem(b.setNumber, b.condition, b.owner))
        is FollowUp.WantedItemMoved -> {
            val target = rememberKey(WantedItemView(setNumber = b.setNumber, condition = b.condition, userId = b.too))
            // If the target already had the item, the server merges: one remains.
            val present = list.any { rememberKey(it) == target }
            list.mapNotNull {
                if (it.setNumber != b.setNumber || it.condition != b.condition || it.userId != b.of) {
                    it
                } else if (present) null else it.copy(userId = b.too)
            }
        }
        is Editing.SetQuantity, is Editing.RecordSet, is Editing.RecordPart, is Editing.EditPart,
        is Editing.DeletePart, is Editing.RecordFigure, is Editing.EditFigure, is Editing.DeleteFigure,
        is FollowUp.SetQuantitySet, is FollowUp.SetLocation, is FollowUp.SetRemoved, is FollowUp.SetMoved,
        is FollowUp.SetSummary, is FollowUp.PartLocation, is FollowUp.PartColor, is FollowUp.MinifigLocation,
        is FollowUp.LocationRenamed, is FollowUp.LocationCreated, is FollowUp.LocationDeleted, is FollowUp.LocationDefault,
        is FollowUp.AlarmSet, is FollowUp.AlarmRemoved -> list
    }

    /** A set alert replaces that of the set in the same condition; new ones stand in front as at the server. */
    fun priceAlarms(list: List<PriceAlertView>, b: Effect): List<PriceAlertView> = when (b) {
        is FollowUp.AlarmSet -> {
            val old = list.firstOrNull { it.setNumber == b.alarm.setNumber && it.condition == b.alarm.condition }
            // The single route sends neither name nor image; those of the overview stay.
            val newValue = if (old == null) {
                b.alarm
            } else {
                b.alarm.copy(
                    name = b.alarm.name ?: old.name,
                    imageLocal = b.alarm.imageLocal ?: old.imageLocal,
                    imageUrl = b.alarm.imageUrl ?: old.imageUrl,
                    setImgUrl = b.alarm.setImgUrl ?: old.setImgUrl
                )
            }
            if (old == null) listOf(newValue) + list else list.map { if (it === old) newValue else it }
        }
        is FollowUp.AlarmRemoved -> list.filterNot { it.setNumber == b.setNumber && it.condition == b.condition }
        is Editing, is FollowUp.SetQuantitySet, is FollowUp.SetLocation, is FollowUp.SetRemoved, is FollowUp.SetMoved,
        is FollowUp.SetSummary, is FollowUp.WantedItemMoved, is FollowUp.WantedItemAdopted,
        is FollowUp.PartLocation, is FollowUp.PartColor, is FollowUp.MinifigLocation, is FollowUp.LocationRenamed,
        is FollowUp.LocationCreated, is FollowUp.LocationDeleted, is FollowUp.LocationDefault -> list
    }

    /** The supply follows creating, renaming, deleting and the star; at most one place carries it. */
    fun storageLocations(list: List<StockLocationView>, b: Effect): List<StockLocationView> = when (b) {
        is FollowUp.LocationCreated ->
            if (list.any { it.location.id == b.location.id }) list else list + StockLocationView(location = b.location, default = false)
        is FollowUp.LocationRenamed -> list.map { if (it.location.id == b.newValue.id) it.copy(location = b.newValue) else it }
        is FollowUp.LocationDeleted -> list.filterNot { it.location.id == b.id }
        is FollowUp.LocationDefault -> list.map { it.copy(default = it.location.id == b.id) }
        is Editing, is FollowUp.SetQuantitySet, is FollowUp.SetLocation, is FollowUp.SetRemoved, is FollowUp.SetMoved,
        is FollowUp.SetSummary, is FollowUp.WantedItemMoved, is FollowUp.WantedItemAdopted,
        is FollowUp.PartLocation, is FollowUp.PartColor, is FollowUp.MinifigLocation, is FollowUp.AlarmSet,
        is FollowUp.AlarmRemoved -> list
    }

    fun rememberKey(m: WantedItemView) = "${m.setNumber}|${m.condition.identifier}|${m.userId}"
}
