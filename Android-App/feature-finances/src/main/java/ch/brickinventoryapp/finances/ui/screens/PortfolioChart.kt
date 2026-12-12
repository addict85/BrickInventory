package ch.brickinventoryapp.finances.ui.screens

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.*
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.*
import ch.brickinventoryapp.model.domain.OverviewChartView
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.SegmentChoice
import ch.brickinventoryapp.ui.components.withFont
import ch.brickinventoryapp.ui.theme.LocalChartColors
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.uiinventory.ui.PnlBadge

/** The labels of a chart, already in the display language: the screen formats, the chart places. */
internal class ChartTexts(
    val marketValue: String,
    val xTicks: List<String>,
    val yTicks: List<String>,
    val reference: String?,
    val since: String?,
    /** What TalkBack reads instead of the canvas. */
    val summary: String,
)

/**
 * The value of the collection over the chosen period, drawn exactly as the server placed it
 * (/finance/overview): points, ticks on both axes and the dashed purchase price line in fractions
 * of the area. As on the web page: area under the line, end dot, change „since“ the first day.
 */
@Composable
internal fun PortfolioChart(
    chart: OverviewChartView?,
    texts: ChartTexts?,
    isLoading: Boolean,
    selectedPeriod: String,
    onPeriodChange: (String) -> Unit,
) {
    val colors = LocalChartColors.current
    val measurer = rememberTextMeasurer()
    val axesStyle = MaterialTheme.typography.labelSmall.copy(color = colors.muted)
    val referenceStyle = MaterialTheme.typography.labelSmall.copy(
        color = MaterialTheme.colorScheme.onSurface,
        fontWeight = FontWeight.SemiBold
    )
    Card(Modifier.fillMaxWidth(), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface)) {
        Column(Modifier.padding(Spacing.large)) {
            ChartHeader(texts?.marketValue)
            Spacer(Modifier.height(Spacing.medium))
            when {
                chart == null && isLoading -> Box(Modifier.fillMaxWidth().height(chartHeight()), Alignment.Center) {
                    CircularProgressIndicator(Modifier.size(24.dp))
                }
                chart == null || texts == null || !chart.enoughHistory -> TooFewPoints()
                else -> {
                    Canvas(Modifier.fillMaxWidth().height(chartHeight()).semantics { contentDescription = texts.summary }) {
                        drawOverview(chart, texts, measurer, axesStyle, referenceStyle, colors.line, colors.raster)
                    }
                }
            }
            // Without any history the periods offer nothing to pick (as on the web page).
            if (chart != null && !chart.enoughHistory && selectedPeriod == "max") return@Column
            Spacer(Modifier.height(10.dp))
            SegmentChoice(
                options = listOf(
                    "week" to stringResource(R.string.chart_period_week),
                    "month" to stringResource(R.string.chart_period_month),
                    "year" to stringResource(R.string.chart_period_year),
                    "max" to stringResource(R.string.chart_period_max)
                ),
                chosen = selectedPeriod,
                onChoice = onPeriodChange,
            )
            val change = chart?.change
            if (chart?.enoughHistory == true && change != null && texts?.since != null) {
                Spacer(Modifier.height(Spacing.small))
                @OptIn(ExperimentalLayoutApi::class)
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(Spacing.small),
                    verticalArrangement = Arrangement.spacedBy(Spacing.tiny)
                ) {
                    PnlBadge(change.percent)
                    Text(
                        texts.since,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.align(Alignment.CenterVertically)
                    )
                }
            }
        }
    }
}

/**
 * The plot keeps its height while the axis labels grow with the font: at 200 % two label rows and the value
 * column ate a third of a fixed 180 dp, and the line shrank to a strip.
 */
@Composable
internal fun chartHeight(): Dp = CHART_PLOT + withFont(CHART_LABELS)

private val CHART_PLOT = 132.dp
private val CHART_LABELS = 48.dp

/** „Wert der Sammlung“ with the market value beside it, as in the web page's chart header. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ChartHeader(marketValue: String?) {
    FlowRow(
        Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalArrangement = Arrangement.spacedBy(Spacing.tiny)
    ) {
        Text(
            stringResource(R.string.chart_portfolio_value),
            fontWeight = FontWeight.SemiBold,
            style = MaterialTheme.typography.titleSmall
        )
        if (marketValue != null) {
            Text(
                stringResource(R.string.finance_market_value_label, marketValue),
                style = MaterialTheme.typography.bodySmall,
                fontWeight = FontWeight.SemiBold
            )
        }
    }
}

@Composable
private fun TooFewPoints() {
    Column(
        Modifier.fillMaxWidth().heightIn(min = 80.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(Spacing.tiny, Alignment.CenterVertically)
    ) {
        Text(stringResource(R.string.chart_too_few_title), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold)
        Text(
            stringResource(R.string.chart_too_few_text),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
    }
}

/** The drawing area without margins: x and y of a server fraction (0 left/bottom, 1 right/top). */
private class Area(val left: Float, val top: Float, val width: Float, val height: Float) {
    val bottom: Float get() = top + height
    val right: Float get() = left + width
    fun x(frac: Double) = left + frac.toFloat() * width
    fun y(frac: Double) = top + height - frac.toFloat() * height
}

private fun DrawScope.drawOverview(
    chart: OverviewChartView,
    texts: ChartTexts,
    measurer: TextMeasurer,
    axesStyle: TextStyle,
    referenceStyle: TextStyle,
    line: Color,
    raster: Color,
) {
    val yLabels = texts.yTicks.map { measurer.measure(it, axesStyle) }
    val padL = (yLabels.maxOfOrNull { it.size.width } ?: 0) + 8f
    val padB = measurer.measure("0", axesStyle).size.height + 10f
    val a = Area(padL, 14f, size.width - padL - 16f, size.height - 14f - padB)
    chart.yTicks.forEachIndexed { i, t ->
        val y = a.y(t.frac)
        drawLine(raster, Offset(a.left, y), Offset(a.right, y), 1f)
        val m = yLabels[i]
        drawText(m, topLeft = Offset(a.left - m.size.width - 6f, (y - m.size.height / 2f).coerceIn(0f, a.bottom - m.size.height)))
    }
    drawLine(raster, Offset(a.left, a.top), Offset(a.left, a.bottom), 1f)
    drawTimeTicks(chart, texts, measurer, axesStyle, a, size.height - padB + 5f)
    val pts = chart.points.map { Offset(a.x(it.xFrac), a.y(it.yFrac)) }
    val area = Path().apply {
        moveTo(pts.first().x, a.bottom)
        pts.forEach { lineTo(it.x, it.y) }
        lineTo(pts.last().x, a.bottom)
        close()
    }
    drawPath(area, Brush.verticalGradient(listOf(line.copy(alpha = 0.15f), Color.Transparent), startY = a.top, endY = a.bottom))
    val curve = Path().apply { pts.forEachIndexed { i, p -> if (i == 0) moveTo(p.x, p.y) else lineTo(p.x, p.y) } }
    drawPath(curve, line, style = Stroke(2.5.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round))
    chart.referenceLine?.let { ref ->
        val y = a.y(ref.frac)
        drawLine(
            referenceStyle.color,
            Offset(a.left, y),
            Offset(a.right, y),
            1.5.dp.toPx(),
            pathEffect = PathEffect.dashPathEffect(floatArrayOf(6.dp.toPx(), 4.dp.toPx()))
        )
        texts.reference?.let { label ->
            val m = measurer.measure(label, referenceStyle)
            // Above the line, below when the curve ends right there or there is no room above.
            val above = y - m.size.height - 4f
            val end = pts.last().y
            val below = above < a.top || (end < y && y - end < m.size.height + 8f)
            drawText(m, topLeft = Offset(a.right - m.size.width - 4f, if (below) y + 4f else above))
        }
    }
    drawCircle(Color.White, 5.5.dp.toPx() / 1.4f, pts.last())
    drawCircle(line, 4.dp.toPx() / 1.4f, pts.last())
}

/** The server's ticks under the area; one that would touch its neighbour is left out. */
private fun DrawScope.drawTimeTicks(
    chart: OverviewChartView,
    texts: ChartTexts,
    measurer: TextMeasurer,
    style: TextStyle,
    a: Area,
    top: Float
) {
    var free = Float.NEGATIVE_INFINITY
    chart.xTicks.forEachIndexed { i, t ->
        val m = measurer.measure(texts.xTicks.getOrElse(i) { "" }, style)
        val left = (a.x(t.xFrac) - m.size.width / 2f).coerceIn(a.left, (size.width - m.size.width).coerceAtLeast(a.left))
        if (left < free) return@forEachIndexed
        drawText(m, topLeft = Offset(left, top))
        free = left + m.size.width + 8f
    }
}
