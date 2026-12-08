package ch.brickinventoryapp.state.ui.viewmodel

/** What the settings change about this device's appearance. */
public interface AppearanceActions {
    public fun setLanguage(languageCode: String)
    public fun setBrightness(choice: String)
    public fun setSystemColors(on: Boolean)
    public fun setPreviewHidden(on: Boolean)
    public fun setWidgetValues(on: Boolean)
}
