package ch.brickinventoryapp.model.util

import java.util.Locale

/**
 * Like the web: the device's country form if it matches the app language
 * (de-DE writes 4.894,77, de-CH 4’894.77), otherwise the Swiss form of de, fr and it, en-GB for
 * the rest. In core-model, because the price alert notification in the background (core-data-sync)
 * also formats without UI.
 */
public fun numbersLocale(language: Locale, device: Locale): Locale {
    val target = language.language.takeIf { it in SWISS_LANGUAGES } ?: "en"
    val country = language.country.takeIf { language.language == target && it.length == 2 }
        ?: device.country.takeIf { device.language == target && it.length == 2 }
    return Locale.forLanguageTag(if (country != null) "$target-$country" else if (target in SWISS_LANGUAGES) "$target-CH" else "en-GB")
}

/**
 * The locale a NumberFormat is built with. CLDR's fr-CH and it-CH are not how Switzerland writes
 * amounts and differ between JVM and Android ICU (fr-CH „1 863,9“, it-CH „SFr.“); every Swiss
 * locale therefore takes de-CH's „1’863.90“. Dates and month names keep [locale].
 */
public fun numberFormatLocale(locale: Locale): Locale = if (locale.country == "CH") SWISS_NUMBERS else locale

private val SWISS_LANGUAGES = setOf("de", "fr", "it")
private val SWISS_NUMBERS = Locale.forLanguageTag("de-CH")

/**
 * The web's Intl groups de-CH thousands with ' (U+0027), the platform's CLDR with ’ (U+2019):
 * the same amount looked different in the two clients. Every formatted number goes through
 * here; the input parser (NumericInput) accepts both signs.
 */
public fun webGrouping(formatted: String): String = formatted.replace('\u2019', '\'')

/**
 * French sets the percent sign apart with a narrow no-break space („+16,1 %“), whatever the number
 * format's region writes: de-CH has none, fr-FR's CLDR a wide one depending on the JDK. Same rule as
 * the web's fmtPct(). [language] is the app language, not the number format's locale.
 */
public fun percentSpacing(formatted: String, language: Locale): String =
    if (language.language == "fr") formatted.replace(SPACE_AND_PERCENT, "\u202F%") else formatted

private val SPACE_AND_PERCENT = Regex("""[\s\u00A0\u202F]*%""")
