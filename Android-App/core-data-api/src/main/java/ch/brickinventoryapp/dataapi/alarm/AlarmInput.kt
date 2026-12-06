package ch.brickinventoryapp.dataapi.alarm

import ch.brickinventoryapp.model.domain.Money

/**
 * What becomes of what someone types into the threshold field. Saved while typing,
 * debounced, like the purchase price — not only on focus loss: on the phone one types the number,
 * closes the keyboard and goes back, and that focus change never comes.
 */
public object AlarmInput {

    /**
     * Quiet time before saving, as in the web app (ALARM_RUHE). Longer than for search: an alert creates something,
     * and pondering between „24“ and „249.90“ must not leave a threshold at 24 that fires at once.
     */
    public const val QUIET_MS: Long = 800L

    /**
     * The typed string as an amount — or `null` if the alert should go away. Emptying the
     * field is the natural gesture to get rid of an alert; a separate
     * button would be a second path for the same intent.
     */
    public fun number(raw: String): Money? {
        val z = Money.fromText(raw.replace(',', '.')) ?: return null
        // Non-positive thresholds are no alert but one that never
        // or always reports. The server rejects them as well
        // (checkInput in `src/finances/priceAlert.ts`) — here it catches the request
        // even before.
        return z.takeIf { it.positive }
    }
}
