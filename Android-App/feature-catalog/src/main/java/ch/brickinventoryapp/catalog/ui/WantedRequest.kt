package ch.brickinventoryapp.catalog.ui

import ch.brickinventoryapp.model.domain.AlertDirection
import ch.brickinventoryapp.model.domain.Condition

/**
 * "Add to watchlist" from the catalog detail. The threshold stays text: empty means
 * "no alert", not "threshold 0", and it's converted at the one place that
 * can do it (AlertInput). [account] is the target account, null without a household.
 */
public data class WantedRequest(
    val setNumber: String,
    val condition: Condition,
    val direction: AlertDirection,
    val thresholdRaw: String,
    val account: Int?,
)
