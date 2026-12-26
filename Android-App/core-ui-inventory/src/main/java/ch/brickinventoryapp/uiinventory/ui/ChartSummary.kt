package ch.brickinventoryapp.uiinventory.ui

import ch.brickinventoryapp.model.domain.OverviewChartView
import java.time.Instant

/**
 * What TalkBack says about the value chart: from when to when, start and
 * end value, change. A canvas has no semantics of its own; without this the
 * chart would be invisible to screen readers.
 */
public data class ChartSummary(
    val from: Instant,
    val until: Instant,
    val begin: Double,
    val end: Double,
    val changePercent: Double?,
)

/** Null without a history; days, values and change as the server sent them. */
public fun chartSummary(chart: OverviewChartView): ChartSummary? {
    if (!chart.enoughHistory || chart.points.size < 2) return null
    val first = chart.points.first()
    val last = chart.points.last()
    return ChartSummary(
        from = first.date,
        until = last.date,
        begin = first.value.asDouble(),
        end = last.value.asDouble(),
        changePercent = chart.change?.percent,
    )
}
