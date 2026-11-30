package ch.brickinventoryapp.app.widget

import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.FinanceOverviewView
import ch.brickinventoryapp.model.util.fmtDatum
import ch.brickinventoryapp.ui.util.fmtMoney
import ch.brickinventoryapp.ui.util.fmtPercent
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Locale

/**
 * What the home screen widget shows: collection value, P&L today and in total.
 * As its own model so that the widget can show the numbers from the store even without network
 * and the calculation stays checkable without Android.
 */
@Serializable
data class WidgetNumbers(
    @SerialName("waehrung") val currency: CurrencyCode,
    @SerialName("wert") val value: Double? = null,
    @SerialName("gesamt") val total: Double? = null,
    @SerialName("gesamtProzent") val totalPercent: Double? = null,
    @SerialName("heute") val today: Double? = null,
    @SerialName("heuteProzent") val todayPercent: Double? = null,
    /** When the numbers were fetched, milliseconds since 1970. */
    @SerialName("stand") val state: Long = 0,
)

/**
 * Value and total P&L as the server's overview states them, the same numbers as the finance
 * cards. „Today“ is the step between the weekly chart's last two points, one per day, the last
 * being today's market value.
 */
fun widgetNumbers(overview: FinanceOverviewView?, now: Long): WidgetNumbers? {
    overview ?: return null
    val c = overview.cards
    val points = overview.chart.points
    val (today, todayPercent) = if (points.size >= 2) {
        val before = points[points.size - 2].value.asDouble()
        val diff = points.last().value.asDouble() - before
        diff to (if (before != 0.0) diff / before * 100 else null)
    } else null to null
    return WidgetNumbers(overview.currency, c.marketValue.asDouble().takeIf { it > 0 }, c.pnlAmount?.asDouble(), c.pnlPercent,
        today, todayPercent, now)
}

/**
 * What the widget may show: signed out nothing, even if the store still holds
 * numbers. Emptying on sign-out can fail to happen (process ended, error in the
 * hook); the home screen should then not show numbers of a foreign account.
 */
fun widgetDisplay(stored: WidgetNumbers?, loggedIn: Boolean): WidgetNumbers? =
    if (loggedIn) stored else null

/** What the worker does without a token. */
enum class WithoutToken { CLEAR, LATER }

/**
 * Signed out, the store is emptied. With a locked device the token has merely not been
 * read yet (its key only works unlocked); emptied, an empty widget would stand there
 * after unlocking until the next run.
 */
fun withoutToken(deviceLocked: Boolean): WithoutToken = if (deviceLocked) WithoutToken.LATER else WithoutToken.CLEAR

/** Instead of an amount, as long as the user has not allowed money values in the widget. */
const val WIDGET_HIDDEN = "••••"

/**
 * Value, P&L today and in total as text. Without permission ([show]) hidden: the widget
 * lies on the home screen, readable for anyone who sees the phone.
 */
fun widgetValues(z: WidgetNumbers, show: Boolean): Triple<String, String, String> =
    if (!show) Triple(WIDGET_HIDDEN, WIDGET_HIDDEN, WIDGET_HIDDEN)
    else Triple(
        z.value?.let { fmtMoney(it, z.currency) } ?: "—",
        gvText(z.today, z.todayPercent, z.currency),
        gvText(z.total, z.totalPercent, z.currency),
    )

/** An amount with sign and, if known, the percentage next to it. */
fun gvText(amount: Double?, percent: Double?, currency: CurrencyCode): String {
    if (amount == null) return "—"
    val sign = if (amount > 0.005) "+" else ""
    val money = sign + fmtMoney(amount, currency)
    return if (percent != null) "$money (${fmtPercent(percent)})" else money
}

/**
 * The worker fetches hourly; numbers older than a day mean it has been stuck (offline, battery
 * saver), and a value on the home screen should not look current then.
 */
const val WIDGET_STALE_AFTER_MS = 24L * 60 * 60 * 1000

/** When the numbers are from ([stamp], null if unknown) and whether they are shown dimmed. */
data class WidgetAge(val stamp: String?, val stale: Boolean)

/**
 * Today only the time („14:05“), otherwise the date: a time alone would read as today's.
 * Without a fetch time (stores from before it was saved) the numbers count as old.
 */
fun widgetAge(state: Long, now: Long, zone: ZoneId, locale: Locale): WidgetAge {
    if (state <= 0) return WidgetAge(null, stale = true)
    val fetched = Instant.ofEpochMilli(state).atZone(zone)
    val today = fetched.toLocalDate() == Instant.ofEpochMilli(now).atZone(zone).toLocalDate()
    // The date in the app's one form with the full year; the short style wrote „27.11.26“.
    val stamp = if (today) DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT).withLocale(locale).format(fetched)
        else fmtDatum(fetched.toLocalDate().toString(), locale)
    return WidgetAge(stamp, stale = now - state > WIDGET_STALE_AFTER_MS)
}
