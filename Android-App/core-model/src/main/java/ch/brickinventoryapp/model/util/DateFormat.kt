package ch.brickinventoryapp.model.util

import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.Locale

/**
 * Short date from a server ISO date, the same form as the web app (de „03.09.2026“, en-US „09/03/2026“).
 * No time zone conversion: an acquisition date is a calendar day, hours would turn it into the previous day.
 * Null if [iso] holds nothing usable.
 */
public fun fmtDate(iso: String?, locale: Locale, year: DateYear = DateYear.FULL): String? {
    val day = iso?.take(10) ?: return null
    val parts = day.split("-")
    if (parts.size != 3) return null
    val (j, m, t) = parts
    if (j.length != 4 || m.length != 2 || t.length != 2) return null
    if (!(j + m + t).all { it.isDigit() }) return null
    val yearText = when (year) { DateYear.FULL -> j
        DateYear.SHORT -> j.takeLast(2)
        DateYear.WITHOUT -> "" }
    return if (locale.language != "en") {
        (if (year == DateYear.WITHOUT) "$t.$m." else "$t.$m.$yearText")
    } else {
        english(t.toInt(), m.toInt(), yearText, us = locale.country == "US")
    }
}

/** English with month names: „01/08/2026“ would mean January 8 to US readers. */
private fun english(day: Int, month: Int, yearText: String, us: Boolean): String? {
    val name = MONTHS_EN.getOrNull(month - 1) ?: return null
    return when {
        yearText.isEmpty() -> if (us) "$name $day" else "$day $name"
        us -> "$name $day, $yearText"
        else -> "$day $name $yearText"
    }
}

private val MONTHS_EN = listOf("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")

/** How much of the year [fmtDate] shows. */
public enum class DateYear { FULL, SHORT, WITHOUT }

/**
 * ISO timestamp from a server response as time of day — HH:MM:SS, for the
 * admin log as in the web app (`public/js/logviewer.js`): without a time
 * „just now or from yesterday?“ cannot be answered.
 */
public fun fmtClockTime(
    iso: String?,
    locale: Locale = Locale.getDefault(),
    twentyFour: Boolean = true,
): String? = fmtClockTime(timestamp(iso), locale, twentyFour)

/** Like [fmtClockTime] for an already read point in time. */
public fun fmtClockTime(parseInstant: Instant?, locale: Locale = Locale.getDefault(), twentyFour: Boolean = true): String? =
    parseInstant?.let { timeOfDayFormat(locale, twentyFour, seconds = true).withZone(ZoneId.systemDefault()).format(it) }

/**
 * A point in time of the server; without zone UTC applies, a bare day is its start in UTC
 * (purchase dates are set by the user as a day). Unreadable means null.
 */
public fun parseInstant(iso: String?): Instant? = timestamp(iso)
    ?: iso?.trim()?.let { runCatching { LocalDate.parse(it).atStartOfDay(ZoneOffset.UTC).toInstant() }.getOrNull() }

/** Only with time of day: a bare day has none, [fmtClockTime] then shows nothing instead of midnight. */
private fun timestamp(iso: String?): Instant? {
    if (iso.isNullOrBlank()) return null
    val text = iso.trim().replace(' ', 'T')
    return runCatching { OffsetDateTime.parse(text).toInstant() }
        .recoverCatching { LocalDateTime.parse(text).toInstant(ZoneOffset.UTC) }
        .getOrNull()
}

/**
 * The calendar day in UTC as the server writes it: [fmtDate] does not convert into the zone
 * of the device, because hours would otherwise turn an acquisition day into the previous day.
 */
public fun Instant.calendarDay(): LocalDate = atOffset(ZoneOffset.UTC).toLocalDate()

/** Like [fmtDate] for an already read point in time or day. */
public fun fmtDate(time: Instant?, locale: Locale, year: DateYear = DateYear.FULL): String? =
    time?.let { fmtDate(it.calendarDay().toString(), locale, year) }

/**
 * Point in time of a cached state, on the clock of whoever
 * reads it — like [fmtClockTime]. Day and time, because „state from 14:03" without a day
 * does not say whether it is from today.
 */
public fun fmtStatus(
    millis: Long,
    locale: Locale,
    zone: ZoneId = ZoneId.systemDefault(),
    twentyFour: Boolean = true,
    year: DateYear = DateYear.FULL,
): String {
    val time = Instant.ofEpochMilli(millis).atZone(zone)
    // A comma between day and time, as the web page writes it (Intl: „27.10.2026, 06:00“).
    return fmtDate(time.toLocalDate().toString(), locale, year) + ", " + timeOfDayFormat(locale, twentyFour).format(time)
}

/**
 * The time as the device has it set: 24 hours („14:05“) or 12 with
 * day period in the app's language („2:05 PM“). A fixed „HH:mm“ showed a device set to
 * 12 hours a different clock than in the status bar.
 */
internal fun timeOfDayFormat(locale: Locale, twentyFour: Boolean, seconds: Boolean = false): DateTimeFormatter =
    DateTimeFormatter.ofPattern(
        (if (twentyFour) "HH:mm" else "h:mm") + (if (seconds) ":ss" else "") + (if (twentyFour) "" else " a"),
        locale,
    )
