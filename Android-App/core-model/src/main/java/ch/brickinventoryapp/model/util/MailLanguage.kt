package ch.brickinventoryapp.model.util

/**
 * The language a mail from the server is to be written in: the app's own if the server names it among
 * [offered] (registration status, share list). An older server names none and writes only de and en, so
 * every other language asks for English there instead of being refused.
 */
public fun mailLanguage(appLanguage: String, offered: Collection<String>): String = when {
    appLanguage in offered -> appLanguage
    appLanguage == "de" -> "de"
    else -> "en"
}
