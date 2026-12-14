package ch.brickinventoryapp.uiinventory.ui

import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.util.DateYear
import ch.brickinventoryapp.model.util.calendarDay
import ch.brickinventoryapp.model.util.fmtDatum
import ch.brickinventoryapp.model.util.numberFormatLocale
import ch.brickinventoryapp.model.util.webGrouping
import ch.brickinventoryapp.ui.util.withCurrencyGap
import java.text.NumberFormat
import java.time.Instant
import java.time.format.DateTimeFormatter
import java.util.Currency
import java.util.Locale
import kotlin.math.abs

/*
 * Labels of the value chart in the app's language. WHERE a tick stands the server decides (/finance/overview,
 * x_ticks and y_ticks); here only its day or amount is written, in the same form as the web page: days like
 * every date in the app without the year, months with the year („Okt. 2026“), amounts whole.
 */

/** A time tick's label: the calendar day as the server sent it, without the device's zone. */
public fun tickDate(day: Instant, monthly: Boolean, locale: Locale): String =
    if (monthly) {
        DateTimeFormatter.ofPattern("MMM yyyy", locale).format(day.calendarDay())
    } else {
        fmtDatum(day, locale, DateYear.WITHOUT).orEmpty()
    }

/**
 * An amount of the value axis, whole, in the response's currency with thousands per [locale].
 * [compact] for large text: „1,7k“ without a currency — written out, the axis took up a third
 * of the chart width at 200 %; the amount stands in the cards beside it.
 */
public fun axisAmount(value: Money, currencyCode: CurrencyCode, locale: Locale, compact: Boolean = false): String {
    if (compact) return compactAmount(value.asDouble(), locale)
    val nf = runCatching {
        NumberFormat.getCurrencyInstance(numberFormatLocale(locale)).apply {
            currency = Currency.getInstance(currencyCode.code)
            maximumFractionDigits = 0
            minimumFractionDigits = 0
        }
    }.getOrNull() ?: return compactAmount(value.asDouble(), locale)
    return withCurrencyGap(webGrouping(nf.format(value.asBigDecimal())))
}

/** An amount in at most four characters plus unit: 850, 1,7k, 12k, 1,2M. */
internal fun compactAmount(value: Double, locale: Locale): String {
    val nf = NumberFormat.getNumberInstance(numberFormatLocale(locale)).apply {
        maximumFractionDigits = 1
        minimumFractionDigits = 0
    }
    val amount = abs(value)
    return when {
        amount >= 1_000_000 -> nf.format(value / 1_000_000) + "M"
        amount >= 10_000 -> nf.apply { maximumFractionDigits = 0 }.format(value / 1_000) + "k"
        amount >= 1_000 -> nf.format(value / 1_000) + "k"
        else -> nf.apply { maximumFractionDigits = 0 }.format(value)
    }
}
