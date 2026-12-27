package ch.brickinventoryapp.uiinventory.finances

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.stringResource
import ch.brickinventoryapp.model.domain.FinanceOverviewView
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.util.fmtDatum
import ch.brickinventoryapp.model.util.fmtStatus
import ch.brickinventoryapp.model.util.numbersLocale
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.twoColumn
import ch.brickinventoryapp.ui.util.fmtPercent
import ch.brickinventoryapp.uiinventory.ui.axisAmount
import ch.brickinventoryapp.uiinventory.ui.chartSummary
import ch.brickinventoryapp.uiinventory.ui.tickDate
import java.time.Instant
import java.util.Locale

// The frame of the finances page that the owner and a guest of a share see alike: labels, locale and columns.

/** The locale of numbers and dates; the configuration is the key, so a language change reformats. */
@Composable
public fun rememberNumbersLocale(): Locale {
    val config = LocalConfiguration.current
    return remember(config) { numbersLocale(config.locales[0], Locale.getDefault()) }
}

/** The chart's labels in the display language: amounts short at large font („1.7k“). */
@Composable
public fun chartTexts(o: FinanceOverviewView, locale: Locale, compact: Boolean, fmtValue: (Money?) -> String): ChartTexts {
    val c = o.chart
    val day = { at: Instant -> fmtDatum(at, locale).orEmpty() }
    val amount = { v: Double -> fmtValue(Money.from(v)) }
    val summary = chartSummary(c)?.let { z ->
        val percent = z.changePercent
        if (percent == null) {
            stringResource(R.string.chart_summary_no_change, day(z.from), day(z.until), amount(z.begin), amount(z.end))
        } else {
            stringResource(R.string.chart_summary, day(z.from), day(z.until), amount(z.begin), amount(z.end), fmtPercent(percent))
        }
    }
    return ChartTexts(
        marketValue = fmtValue(o.cards.marketValue),
        xTicks = c.xTicks.map { tickDate(it.date, it.monthly, locale) },
        yTicks = c.yTicks.map { axisAmount(it.value, o.currency, locale, compact) },
        reference = c.referenceLine?.let { stringResource(R.string.chart_reference, fmtValue(it.value)) },
        since = c.change?.let { stringResource(R.string.chart_change_since, day(it.since)) },
        summary = summary.orEmpty(),
    )
}

/** A moment as date and time of day in the app's one form („28.10.2026, 06:00“), never a two-digit year. */
public fun fmtDateTime(at: Instant, locale: Locale): String = fmtStatus(at.toEpochMilli(), locale)

/**
 * From tablet width on, two columns like the set detail page: the overview on the left, the
 * rows on the right. Single-column, the amount and label of a row sat an arm's length apart.
 * The sum closes off the rows on the right: on the left it stood next to a half-empty column.
 */
@Composable
public fun FinanceColumns(
    widthDp: Float,
    listState: LazyListState,
    edge: PaddingValues,
    spacing: Arrangement.Vertical,
    overview: LazyListScope.() -> Unit,
    rows: LazyListScope.() -> Unit,
) {
    if (twoColumn(widthDp)) {
        Row(Modifier.fillMaxSize()) {
            LazyColumn(Modifier.weight(1f).fillMaxHeight(), contentPadding = edge, verticalArrangement = spacing) {
                overview()
            }
            LazyColumn(
                Modifier.weight(1f).fillMaxHeight(),
                state = listState,
                contentPadding = edge,
                verticalArrangement = spacing
            ) {
                rows()
            }
        }
    } else {
        LazyColumn(state = listState, contentPadding = edge, verticalArrangement = spacing) {
            overview()
            rows()
        }
    }
}
