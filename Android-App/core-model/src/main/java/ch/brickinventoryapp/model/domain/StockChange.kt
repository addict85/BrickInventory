package ch.brickinventoryapp.model.domain

// What an edit of the stock carries when it waits in the outbox or the store catches up.

/** A wishlist item that shall be created; [owner] null means the own account. */
public data class WantedRequest(val setNumber: String, val condition: Condition = Condition.NEW, val owner: Int? = null)

/**
 * The new quantity of a manual part or a figure. With [step] two devices add
 * up (quantity_delta); a server without it takes [quantity], then the last one wins.
 * Only the quantity: the server books a price or condition sent along on the newest remaining purchase, so a „−“
 * that removed a purchase would overwrite the price of an older one. Both change on the purchase itself.
 */
public data class QuantityChange(val quantity: Int, val step: Int? = null)

/**
 * What a manual part or figure carries that an edit can overwrite — the own edit or the server's state
 * when the two collided. null fields: not part of the edit. [deleted]: the edit removes the entry.
 */
public data class EntryValues(
    val quantity: Int? = null,
    val unitPrice: Money? = null,
    val condition: Condition? = null,
    val blNumber: String? = null,
    val deleted: Boolean = false,
    /** Only for the server's side: the version a renewed attempt names. */
    val version: String? = null,
)

/**
 * The purchase total of a set after a purchase change, complete: a price null means
 * „none recorded“, not „unknown“.
 */
public data class SetTotals(
    val setNumber: String,
    val condition: Condition,
    val states: List<Condition>,
    val used: Int,
    val highestPurchasePrice: Money?,
    val averagePurchasePrice: Money?,
)
