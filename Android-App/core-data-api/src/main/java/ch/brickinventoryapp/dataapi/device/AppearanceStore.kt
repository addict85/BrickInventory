package ch.brickinventoryapp.dataapi.device

import ch.brickinventoryapp.model.appearance.Design

/**
 * How the app looks on this device. Synchronous because already the first frame
 * depends on it; on the device the DevicesStore, in the test an in-memory version.
 */
interface AppearanceStore {
    fun rememberedDesign(): Design
    fun brightness(): String
    fun applyBrightness(choice: String)
    fun systemColors(): Boolean
    fun applySystemColors(an: Boolean)
    fun hidePreview(): Boolean
    fun applyPreviewHidden(an: Boolean)
    fun showWidgetValues(): Boolean
    fun showSetWidgetValues(an: Boolean)
    suspend fun saveLanguage(lang: String)
}
