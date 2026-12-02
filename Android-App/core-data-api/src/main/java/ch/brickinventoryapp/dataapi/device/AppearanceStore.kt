package ch.brickinventoryapp.dataapi.device

import ch.brickinventoryapp.model.appearance.Design

/**
 * How the app looks on this device. Synchronous because already the first frame
 * depends on it; on the device the DevicesStore, in the test an in-memory version.
 */
public interface AppearanceStore {
    public fun rememberedDesign(): Design
    public fun brightness(): String
    public fun applyBrightness(choice: String)
    public fun systemColors(): Boolean
    public fun applySystemColors(an: Boolean)
    public fun hidePreview(): Boolean
    public fun applyPreviewHidden(an: Boolean)
    public fun showWidgetValues(): Boolean
    public fun showSetWidgetValues(an: Boolean)
    public suspend fun saveLanguage(lang: String)
}
