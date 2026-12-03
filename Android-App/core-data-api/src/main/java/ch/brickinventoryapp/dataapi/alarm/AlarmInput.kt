package ch.brickinventoryapp.dataapi.alarm

import ch.brickinventoryapp.model.domain.Money

/**
 * What becomes of what someone types into the threshold field. Saved while typing,
 * debounced, like the purchase price — not only on focus loss: on the phone one types the number,
 * closes the keyboard and goes back, and that focus change never comes.
 */
public object AlarmInput {

    /**
     * How long it must be quiet before saving. The same number as in the web app (ALARM_RUHE in
     * `public/js/admin.js`), so that the same field behaves the same in both places. 800 ms instead of 350 as
     * for the search: an alert creates something, and whoever briefly ponders between „24“ and „249.90“
     * should not get a threshold at 24 that reports immediately.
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
