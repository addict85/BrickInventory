package ch.brickinventoryapp.dataapi.alert

/** One fetch of triggered price alerts; the worker every few hours, the app on opening. */
public interface PriceAlertRepository {
    /** @return false only when the server was not reachable. */
    public suspend fun pass(): Boolean
}

/**
 * The set number that a tapped price-alert notification should open. Shared by whoever builds the
 * intent (core-data-sync) and the app's own, non-exported MessageEntryPoint, the only one that reads it.
 */
public const val PRICE_ALERT_SET_EXTRA: String = "preisalarm_set"
