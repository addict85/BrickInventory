package ch.brickinventoryapp.data.util

import android.content.Context
import ch.brickinventoryapp.dataapi.language.AppLanguage

/**
 * The app language for code that holds a [Context]: workers, notifications, the widget. It stays out of
 * core-data-api, which is plain Kotlin; areas only choose the language, they never need the context.
 */
public interface LocalizedLanguage : AppLanguage {
    /**
     * [base] in the chosen app language, for services and other non-activity contexts: below
     * Android 13 they otherwise speak the system language.
     */
    public fun localizedContext(base: Context): Context
}
