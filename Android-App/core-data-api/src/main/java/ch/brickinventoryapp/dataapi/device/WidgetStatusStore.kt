package ch.brickinventoryapp.dataapi.device

/**
 * The most recently fetched numbers of the home screen widget, encrypted in the
 * device store; only the widget knows what stands in the text (JSON). Synchronous because
 * Glance reads without the widget's coroutine.
 */
public interface WidgetStatusStore {
    public fun widgetStatus(): String?
    public fun setWidgetStatus(text: String)
    public fun emptyWidgetStatus()
}
