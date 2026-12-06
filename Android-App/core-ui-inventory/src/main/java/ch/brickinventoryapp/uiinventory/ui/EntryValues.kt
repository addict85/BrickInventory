package ch.brickinventoryapp.uiinventory.ui

import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.MemberView
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.ui.util.NumericInput

/**
 * The four inputs as the server needs them, one conversion for both dialogs; without a household no owner goes along.
 * An unreadable input is not silently turned into one or "no price": whoever saves asks [entryInvalid] first.
 */
public data class EntryValues(
    val count: Int,
    val price: Money?,
    val condition: Condition,
    val owner: Int?,
)

/**
 * @param household The household's accounts — with at most one, NO
 *                 owner goes along.
 */
public fun entryValues(
    count: String,
    price: String,
    condition: Condition,
    owner: Int?,
    household: List<MemberView>,
): EntryValues = EntryValues(
    count = count.toIntOrNull() ?: 1,
    price = NumericInput.readMoney(price),
    condition = condition,
    owner = if (household.size > 1) owner else null,
)

/** Whether quantity or price carry something unreadable; if so the dialog doesn't save, and the field says why. */
public fun entryInvalid(count: String, price: String): Boolean =
    NumericInput.quantityInvalid(count) || NumericInput.priceInvalid(price)
