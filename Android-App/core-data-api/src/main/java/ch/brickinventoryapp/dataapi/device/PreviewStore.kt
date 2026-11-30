package ch.brickinventoryapp.dataapi.device

/** What the settings need from the preview store: show the usage, empty it. */
interface PreviewStore {
    fun occupied(): Long
    fun clearAll()
}
