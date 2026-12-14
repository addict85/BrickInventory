package ch.brickinventoryapp.uiinventory.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.PriceChartView
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.withFont
import ch.brickinventoryapp.ui.theme.ChartColors
import ch.brickinventoryapp.ui.theme.LocalChartColors
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.ui.util.fmtAmount
import ch.brickinventoryapp.ui.util.fmtMoney
import ch.brickinventoryapp.ui.util.fmtMoneyWhole

/**
 * Price history with two lines (new and used) plus legend, computed in
 * ui/PriceChartMath.kt. Colors from the theme (LocalChartColors), the same as the
 * condition badges and --chart-new/--chart-used on the web.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
public fun PriceChart(chart: PriceChartView, currency: CurrencyCode) {
    val lines  = remember(chart) { PriceChartMath.buildLines(chart) }
    val bounds = remember(lines) { PriceChartMath.bounds(lines) } ?: return
    if (lines.isEmpty()) return

    // Low and high across BOTH series — the same scale. No „Current“: the current
    // price is already shown above by each card, it would otherwise stand there three times.
    val allValues = lines.flatMap { it.points }.map { it.value }
    val deepHigh = stringResource(
        R.string.price_chart_low_high,
        fmtMoney(allValues.min(), currency),
        fmtMoney(allValues.max(), currency)
    )
    // Below three data points a line makes no statement: two points without an axis
    // read like a trend. Then low and high and a sentence why there's no chart.
    if (lines.maxOf { it.points.size } < MIN_POINTS_HISTORY) {
        Text(deepHigh, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold)
        Text(
            stringResource(R.string.price_chart_too_few),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        return
    }
    val look = ChartLook(LocalChartColors.current, stringResource(R.string.condition_new), stringResource(R.string.condition_used))
    PriceChartLegend(deepHigh, lines, look)
    PriceChartPlot(lines, bounds, currency, look)

    // Edge label of the time axis — the server's shared axis.
    PriceChartMath.axisRange(chart)?.let { (first, last) ->
        Row(
            Modifier.fillMaxWidth().padding(top = Spacing.hairline),
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Text(
                PriceChartMath.formatDay(first),
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
            Text(
                PriceChartMath.formatDay(last),
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }
    }
}

/** Color and name per condition, the same in legend, lines and description. */
private class ChartLook(private val colors: ChartColors, private val labelNew: String, private val labelUsed: String) {
    fun colorFor(cond: Condition) = if (cond == Condition.USED) colors.used else colors.new
    fun labelFor(cond: Condition) = if (cond == Condition.USED) labelUsed else labelNew
}

/**
 * Legend on top next to low and high: between the fill and the time axis it read like
 * a label on the axis. Only conditions with a line — an entry without a line
 * would look like missing data.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun PriceChartLegend(deepHigh: String, lines: List<ChartLine>, look: ChartLook) {
    FlowRow(
        Modifier.fillMaxWidth().padding(bottom = Spacing.small),
        horizontalArrangement = Arrangement.spacedBy(Spacing.large),
        verticalArrangement = Arrangement.spacedBy(Spacing.tiny),
    ) {
        Text(
            deepHigh,
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        lines.forEach { line ->
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(Spacing.tiny)
            ) {
                // The same pattern as the line: dashed or solid, with its end mark.
                Canvas(Modifier.size(width = 28.dp, height = 10.dp)) {
                    val style = linesStyle(line.condition)
                    val middle = Offset(size.width - 5.dp.toPx(), size.height / 2)
                    drawLine(
                        look.colorFor(line.condition),
                        Offset(0f, size.height / 2),
                        middle,
                        strokeWidth = PRICE_LINE_WIDTH.toPx(),
                        pathEffect = stroke(style)
                    )
                    endMarker(look.colorFor(line.condition), style, middle, 3.5.dp.toPx())
                }
                Text(
                    look.labelFor(line.condition),
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurface
                )
            }
        }
    }
}

/** The value axis on the left and the lines on their guide lines. */
@Composable
private fun PriceChartPlot(lines: List<ChartLine>, bounds: ChartBounds, currency: CurrencyCode, look: ChartLook) {
    val gridColor = MaterialTheme.colorScheme.outlineVariant
    val surfaceCol = MaterialTheme.colorScheme.surface
    // As in the value chart (PortfolioChart): without a description TalkBack skips the canvas.
    val description = PriceChartMath.summary(lines).map { z ->
        stringResource(
            R.string.price_chart_summary,
            look.labelFor(z.condition),
            z.of,
            z.until,
            fmtAmount(z.begin),
            fmtAmount(z.end),
            fmtAmount(z.deep),
            fmtAmount(z.high)
        )
    }.joinToString("; ")
    val axis = PriceChartMath.yTicks(bounds).reversed()
    Row(Modifier.fillMaxWidth().height(withFontHeight(120.dp))) {
        // The value axis: top, middle, bottom — at the guide lines, rounded to whole amounts.
        Column(
            Modifier.fillMaxHeight().padding(end = Spacing.small),
            verticalArrangement = Arrangement.SpaceBetween,
            horizontalAlignment = Alignment.End
        ) {
            axis.forEach { v ->
                Text(
                    fmtMoneyWhole(v, currency),
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    softWrap = false
                )
            }
        }
        val edgeTop = with(LocalDensity.current) {
            (MaterialTheme.typography.labelSmall.lineHeight.toPx() / 2)
        }
        Canvas(modifier = Modifier.weight(1f).fillMaxHeight().semantics { contentDescription = description }) {
            val w = size.width
            val h = size.height
            // Indented as far as half the row of the axis label: the lines
            // then line up with the height of their numbers.
            val topPad = edgeTop
            val usableH = (h - topPad * 2).coerceAtLeast(1f)
            fun px(day: Long) = bounds.xFraction(day) * w
            fun py(v: Double) = topPad + bounds.yFraction(v) * usableH

            // Horizontal guide lines at the three axis values.
            PriceChartMath.yTicks(bounds).forEach { v ->
                val y = py(v)
                drawLine(gridColor, Offset(0f, y), Offset(w, y), strokeWidth = 1f)
            }

            lines.forEach { line ->
                priceLine(
                    line.points.map { Offset(px(it.day), py(it.value)) },
                    look.colorFor(line.condition),
                    linesStyle(line.condition),
                    surfaceCol
                )
            }
        }
    }
}

/** One series: a faint fill under the line, the line, and its end mark. */
private fun DrawScope.priceLine(pts: List<Offset>, color: Color, style: LinesStyle, surfaceCol: Color) {
    val h = size.height
    if (pts.size == 1) {
        endMarker(color, style, pts.first(), 3.dp.toPx())
        return
    }

    // Fill under the line — only as a faint gradient, so two
    // fills on top of each other don't make each other unreadable.
    val fill = Path().apply {
        moveTo(pts.first().x, h)
        pts.forEach { lineTo(it.x, it.y) }
        lineTo(pts.last().x, h)
        close()
    }
    drawPath(
        fill,
        brush = Brush.verticalGradient(
            listOf(color.copy(alpha = 0.16f), color.copy(alpha = 0f))
        )
    )

    val path = Path().apply {
        moveTo(pts.first().x, pts.first().y)
        pts.drop(1).forEach { lineTo(it.x, it.y) }
    }
    drawPath(path, color, style = Stroke(width = PRICE_LINE_WIDTH.toPx(), pathEffect = stroke(style)))

    // End point: a light ring, so it stays visible even where
    // the two lines meet.
    endMarker(surfaceCol, style, pts.last(), 4.dp.toPx())
    endMarker(color, style, pts.last(), 2.5.dp.toPx())
}

/** From this many data points in a series onward, PriceChart shows a line. */
internal const val MIN_POINTS_HISTORY = 3

/**
 * New and used also differ in shape, not just in hue
 * (WCAG 1.4.1): used is dashed and has a square end mark.
 */
internal data class LinesStyle(val dashed: Boolean, val angular: Boolean)

internal fun linesStyle(condition: Condition): LinesStyle = if (condition == Condition.USED) {
    LinesStyle(dashed = true, angular = true)
} else {
    LinesStyle(dashed = false, angular = false)
}

internal fun DrawScope.stroke(style: LinesStyle): PathEffect? =
    if (style.dashed) PathEffect.dashPathEffect(floatArrayOf(6.dp.toPx(), 4.dp.toPx())) else null

private fun DrawScope.endMarker(color: Color, style: LinesStyle, middle: Offset, radius: Float) {
    if (style.angular) {
        drawRect(color, Offset(middle.x - radius, middle.y - radius), Size(radius * 2, radius * 2))
    } else {
        drawCircle(color, radius = radius, center = middle)
    }
}

/** The chart grows with the text size, so the axis numbers don't run into each other. */
@Composable
private fun withFontHeight(basis: Dp): Dp = withFont(basis)
