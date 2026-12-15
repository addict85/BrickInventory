package ch.brickinventoryapp.ui.util

import android.text.format.DateFormat
import androidx.compose.runtime.Composable
import androidx.compose.ui.platform.LocalContext
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.util.DateYear
import ch.brickinventoryapp.model.util.fmtDatum
import ch.brickinventoryapp.model.util.numberFormatLocale
import ch.brickinventoryapp.model.util.percentSpacing
import ch.brickinventoryapp.model.util.webGrouping
import java.math.RoundingMode
import java.text.NumberFormat
import java.time.Instant

/** A date from the server response in the form of the app language — see fmtDatum. */
public fun fmtTag(iso: String?, year: DateYear = DateYear.FULL): String? = fmtDatum(iso, appNumberLocale(), year)

public fun fmtTag(time: Instant?, year: DateYear = DateYear.FULL): String? = fmtDatum(time, appNumberLocale(), year)

/**
 * Amount for an input field: two decimal places in the app language's
 * decimal separator, without thousands grouping — that couldn't be told
 * apart from the decimal separator on save.
 */
public fun fmtInput(v: Double): String {
    val nf = NumberFormat.getNumberInstance(numberFormatLocale(appNumberLocale()))
    nf.isGroupingUsed = false
    nf.minimumFractionDigits = 2
    nf.maximumFractionDigits = 2
    return nf.format(v)
}

public fun fmtInput(amount: Money): String = fmtInput(amount.toCents().toDouble())

/** Whole number with thousands grouping (piece counts, part counts). */
public fun fmtInt(v: Int): String {
    val nf = NumberFormat.getNumberInstance(numberFormatLocale(appNumberLocale()))
    nf.maximumFractionDigits = 0
    return webGrouping(nf.format(v))
}

/**
 * Percentage with one decimal place and a sign as soon as it isn't zero — one version for badges, chart and
 * tiles. [percent] is the value in percent (12.5 means 12.5 %). Where the sign sits the platform decides
 * for the app language; French sets it apart with a narrow space ([percentSpacing]).
 */
public fun fmtPercent(percent: Double): String {
    val language = appNumberLocale()
    val nf = NumberFormat.getPercentInstance(numberFormatLocale(language))
    nf.minimumFractionDigits = 1
    nf.maximumFractionDigits = 1
    // Round first: -0.04 would otherwise read "-0.0 %", a minus before a zero.
    val rounded = Math.round(percent * 10) / 10.0
    if (rounded == 0.0) return percentSpacing(nf.format(0.0), language)
    val text = percentSpacing(webGrouping(nf.format(rounded / 100.0)), language)
    return if (rounded > 0) "+$text" else text
}

/**
 * A share (0.5 means 50 %) as whole percent without sign, for progress and zoom: symbol and spacing per
 * app language like [fmtPercent]. Rounded down, so a progress never reads 100 % before it is done.
 */
public fun fmtShare(share: Double): String {
    val language = appNumberLocale()
    val nf = NumberFormat.getPercentInstance(numberFormatLocale(language))
    nf.maximumFractionDigits = 0
    nf.roundingMode = RoundingMode.DOWN
    return percentSpacing(nf.format(share), language)
}

/** Does the device set the clock to 24 hours? Like the status bar, not by language. */
@Composable
public fun twentyFourHours(): Boolean = DateFormat.is24HourFormat(LocalContext.current)
