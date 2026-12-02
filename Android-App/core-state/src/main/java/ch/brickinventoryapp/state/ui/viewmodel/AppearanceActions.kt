package ch.brickinventoryapp.state.ui.viewmodel

/** What the settings change about this device's appearance. */
public interface AppearanceActions {
    public fun setLanguage(languageCode: String)
    public fun setBrightness(choice: String)
    public fun setSystemColors(an: Boolean)
    public fun setPreviewHidden(an: Boolean)
    public fun setWidgetValues(an: Boolean)
}
