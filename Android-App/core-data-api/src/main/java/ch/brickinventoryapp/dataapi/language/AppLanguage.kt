package ch.brickinventoryapp.dataapi.language

/**
 * The app's own language ("system" or a code from locales_config), apart from the system's. Injected rather than a
 * global object, so a ViewModel or a test names it as a dependency instead of reaching into static state.
 */
public interface AppLanguage {
    /** Applies the saved preference; called at start (Application) and when the user changes it. */
    public fun applyLanguage(languageCode: String)
}
