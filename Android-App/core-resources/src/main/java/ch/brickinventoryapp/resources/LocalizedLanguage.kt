package ch.brickinventoryapp.resources

import android.content.Context

/**
 * Texts in the app's language for code that holds a [Context]: workers, notifications, the widget, the
 * activity. Next to the texts it localizes, so the app reads them without naming the data layer; choosing
 * the language is AppLanguage (core-data-api), which areas use without a context.
 */
public interface LocalizedLanguage {
    /**
     * [base] in the chosen app language, for services and other non-activity contexts: below
     * Android 13 they otherwise speak the system language.
     */
    public fun localizedContext(base: Context): Context
}
