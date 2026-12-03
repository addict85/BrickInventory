package ch.brickinventoryapp.dataapi.device

/** What the settings need from the preview store: show the usage, empty it. */
public interface PreviewStore {
    public fun occupied(): Long
    public fun clearAll()
}
