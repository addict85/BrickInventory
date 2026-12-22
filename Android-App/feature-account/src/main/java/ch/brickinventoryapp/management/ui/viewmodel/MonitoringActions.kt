package ch.brickinventoryapp.management.ui.viewmodel

/**
 * What the management page triggers. None of it waits: the ViewModel executes,
 * writes the state and reports through the app's channel, so that an action does not
 * abort when the screen goes away.
 */
@Suppress("TooManyFunctions") // What one screen triggers; the app's UI tests implement it, so a split would add public API to every area.
public interface MonitoringActions {
    public fun refresh()
    public fun showQueue()
    public fun chooseLog(minutes: Int)
    public fun retry(setNumber: String)
    public fun remove(setNumber: String)
    public fun launch(job: Jobstart)
    public fun setSchedule(name: String, time: String? = null, minutes: Int? = null)
    public fun cancelJob(id: String)
    public fun retryJob(id: String)
    public fun jobKindStart(kind: String, name: String)
    public fun clearJobKind(kind: String)
}

/** The job cards' start buttons; each calls exactly one endpoint. */
public enum class Jobstart { CSV_RECONCILE, PRICE_RUN, STOCK_IMAGES, CATALOG_IMAGES, INSTRUCTIONS }
