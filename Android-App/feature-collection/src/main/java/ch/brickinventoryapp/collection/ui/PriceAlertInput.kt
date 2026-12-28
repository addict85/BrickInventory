package ch.brickinventoryapp.collection.ui

import ch.brickinventoryapp.dataapi.collection.AlertRepository
import ch.brickinventoryapp.model.domain.AlertDirection
import ch.brickinventoryapp.model.domain.AlertInput
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.state.ui.viewmodel.PendingInput

/** The condition an alert is shown for on open — the more common case. */
internal val ALERT_CONDITION_DEFAULT = Condition.NEW

/**
 * A price alert's threshold, saved debounced — used jointly by the set detail and the watchlist-item detail.
 * [input] sends what waits when the screen is left: whoever types and goes back right away shouldn't lose it.
 */
internal class PriceAlertInput(
    private val input: PendingInput,
    private val alerts: AlertRepository,
    /** Message for the message channel; null means: nothing to say. */
    private val report: (String?) -> Unit,
    private val describe: (Outcome.Failure) -> String?,
    /** After saving: reload the set's alerts, notify the overview. */
    private val saved: (setNumber: String) -> Unit,
) {
    /** An empty or unreadable input deletes this condition's alert. */
    fun set(setNumber: String, direction: AlertDirection, raw: String, condition: Condition) {
        input.set(setNumber to condition) {
            val threshold = AlertInput.number(raw)
            val r = if (threshold == null) {
                alerts.deletePriceAlert(setNumber, condition)
            } else {
                alerts.setPriceAlert(setNumber, direction, threshold, condition)
            }
            when (r) {
                is Outcome.Success -> saved(setNumber)
                is Outcome.Failure -> report(describe(r))
            }
        }
    }
}
