package ch.brickinventoryapp.model.util

/**
 * Texts from the resources in the app's language. An interface without Android, so that
 * state and ViewModels get texts without holding a Context themselves.
 */
public interface TextSource {
    public fun text(id: Int, vararg args: Any?): String
    public fun quantity(id: Int, count: Int, vararg args: Any?): String
}
