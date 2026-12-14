package ch.brickinventoryapp.ui.util

import androidx.appcompat.app.AppCompatDelegate
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.util.numberFormatLocale
import ch.brickinventoryapp.model.util.numbersLocale
import ch.brickinventoryapp.model.util.webGrouping
import java.text.NumberFormat
import java.util.Currency
import java.util.Locale

/*
 * Numbers and amounts — one version for the whole app, kept in step with the web app (locale() in
 * `public/i18n.js`), so the same amount looks the same everywhere. Amounts go through the platform's currency
 * formatting: the placement of symbol and amount is not something to get right by hand.
 */

/**
 * Number locale for the configured APP language (AppCompat, the same source as
 * AppLanguage), country from the device. Without an app language, the device's applies.
 */
public fun appNumberLocale(): Locale {
    val device = Locale.getDefault()
    // A JVM test without Robolectric has only Android's stubs, which throw RuntimeException („not mocked“);
    // then the device's applies. Anything else is a real fault and stays visible.
    val app = try {
        AppCompatDelegate.getApplicationLocales().let { if (it.isEmpty) null else it[0] }
    } catch (_: RuntimeException) { null }
    return numbersLocale(app ?: device, device)
}

/**
 * Amount with currency, the counterpart to fmtN() in `public/js/format.js`. An unknown [currencyCode] stands
 * before the amount instead of breaking the display, as in the web app.
 */
public fun fmtMoney(amount: Double, currencyCode: CurrencyCode?): String {
    val loc = appNumberLocale()
    return try {
        val nf = NumberFormat.getCurrencyInstance(numberFormatLocale(loc))
        nf.currency = Currency.getInstance((currencyCode ?: CurrencyCode.EUR).code)
        nf.minimumFractionDigits = 2
        nf.maximumFractionDigits = 2
        withCurrencyGap(webGrouping(nf.format(amount)))
    } catch (_: Exception) {
        "${currencyCode?.code.orEmpty()}\u00A0${fmtAmount(amount)}".trim()
    }
}

/** An amount of money, first rounded to cents like on the server (halves away from zero). */
public fun fmtMoney(amount: Money, currencyCode: CurrencyCode?): String = fmtMoney(amount.toCents().toDouble(), currencyCode)

/** Like [fmtMoney], "—" without an amount. */
public fun fmtMoneyOrDash(amount: Money?, currencyCode: CurrencyCode?): String = amount?.let { fmtMoney(it, currencyCode) } ?: "—"

public fun fmtMoneyWhole(amount: Money, currencyCode: CurrencyCode?): String = fmtMoneyWhole(amount.asDouble(), currencyCode)

/** Whole amount with currency ("CHF 1'720") — for chart axes, as the server delivers them. */
public fun fmtMoneyWhole(amount: Double, currencyCode: CurrencyCode?): String = try {
    val nf = NumberFormat.getCurrencyInstance(numberFormatLocale(appNumberLocale()))
    nf.currency = Currency.getInstance((currencyCode ?: CurrencyCode.EUR).code)
    nf.minimumFractionDigits = 0
    nf.maximumFractionDigits = 0
    withCurrencyGap(webGrouping(nf.format(amount)))
} catch (_: IllegalArgumentException) {
    "${currencyCode?.code.orEmpty()}\u00A0${fmtAmount(amount, 0, 0)}".trim()
}

/**
 * A code made of letters ("CHF") sticks to the amount in en-GB ("CHF812.50"), Intl in
 * the web writes "CHF 812.50". A fixed space in between, so both look the same
 * and the line doesn't break between code and number. Symbols like € stay as they are.
 */
public fun withCurrencyGap(text: String): String =
    text.replace(Regex("""(?<=\p{L})(?=[-−]?\d)|(?<=\d)(?=\p{L})"""), "\u00A0")

/** Amount WITHOUT currency — for places where the currency already stands next to it. */
public fun fmtAmount(v: Double, minFractionDigits: Int = 2, maxFractionDigits: Int = 2): String {
    val nf = NumberFormat.getNumberInstance(numberFormatLocale(appNumberLocale()))
    nf.minimumFractionDigits = minFractionDigits
    nf.maximumFractionDigits = maxFractionDigits
    return webGrouping(nf.format(v))
}

public fun fmtAmount(amount: Money, minFractionDigits: Int = 2, maxFractionDigits: Int = 2): String =
    fmtAmount(amount.toCents().toDouble(), minFractionDigits, maxFractionDigits)
