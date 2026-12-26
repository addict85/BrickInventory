package ch.brickinventoryapp.uiinventory.finances

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.*
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.*
import androidx.compose.ui.unit.Constraints
import ch.brickinventoryapp.model.domain.OverviewChartView
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.SegmentChoice
import ch.brickinventoryapp.ui.components.withFont
import ch.brickinventoryapp.ui.theme.LocalChartColors
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.uiinventory.ui.PnlBadge

/** The labels of a chart, already in the display language: the screen formats, the chart places. */
public class ChartTexts(
    public val marketValue: String,
    public val xTicks: List<String>,
    public val yTicks: List<String>,
    public val reference: String?,
    public val since: String?,
    /** What TalkBack reads instead of the canvas. */
    public val summary: String,
)

/**
 * The value of the collection over the chosen period, drawn exactly as the server placed it
 * (/finance/overview): points, ticks on both axes and the dashed purchase price line in fractions
 * of the area. As on the web page: area under the line, end dot, change „since“ the first day.
 */
@Composable
public fun PortfolioChart(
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
    val labelGround = MaterialTheme.colorScheme.surface
    Card(Modifier.fillMaxWidth(), colors = CardDefaults.cardColors(containerColor = labelGround)) {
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
                        val styles = ChartStyles(axesStyle, referenceStyle, colors.line, colors.raster, labelGround)
                        drawOverview(chart, texts, measurer, styles)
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
public fun chartHeight(): Dp = CHART_PLOT + withFont(CHART_LABELS)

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

/** Colours and text styles of the drawing; [labelGround] is the card's surface behind the purchase price label. */
private class ChartStyles(
    val axes: TextStyle,
    val reference: TextStyle,
    val line: Color,
    val raster: Color,
    val labelGround: Color,
)

private fun DrawScope.drawOverview(
    chart: OverviewChartView,
    texts: ChartTexts,
    measurer: TextMeasurer,
    styles: ChartStyles,
) {
    val axesStyle = styles.axes
    val raster = styles.raster
    val line = styles.line
    val yLabels = texts.yTicks.map { measurer.measure(it, axesStyle) }
    val gap = AXIS_GAP.toPx()
    val padL = (yLabels.maxOfOrNull { it.size.width } ?: 0) + gap + 2f
    val padB = measurer.measure("0", axesStyle).size.height + 10f
    val a = Area(padL, 14f, size.width - padL - 16f, size.height - 14f - padB)
    chart.yTicks.forEachIndexed { i, t ->
        val y = a.y(t.frac)
        drawLine(raster, Offset(a.left, y), Offset(a.right, y), 1f)
        val m = yLabels[i]
        drawText(m, topLeft = Offset(a.left - m.size.width - gap, (y - m.size.height / 2f).coerceIn(0f, a.bottom - m.size.height)))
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
    chart.referenceLine?.let { ref -> drawReference(a.y(ref.frac), texts.reference, measurer, styles, a, pts) }
    drawCircle(Color.White, 5.5.dp.toPx() / 1.4f, pts.last())
    drawCircle(line, 4.dp.toPx() / 1.4f, pts.last())
}

/**
 * The dashed purchase price line and its label. The label stands on the card's surface beside the line, so
 * the dashes never strike it through ([labelPlace]).
 */
@Suppress("LongParameterList") // The drawing's parts, each read once.
private fun DrawScope.drawReference(y: Float, label: String?, measurer: TextMeasurer, styles: ChartStyles, a: Area, curve: List<Offset>) {
    val dash = 1.5.dp.toPx()
    drawLine(
        styles.reference.color,
        Offset(a.left, y),
        Offset(a.right, y),
        dash,
        pathEffect = PathEffect.dashPathEffect(floatArrayOf(6.dp.toPx(), 4.dp.toPx()))
    )
    label ?: return
    val pad = Offset(LABEL_PAD_X.toPx(), LABEL_PAD_Y.toPx())
    // At a large display or font the label is wider than the plot: it wraps instead of running off the left edge.
    val room = Constraints(maxWidth = (a.width - 2 * pad.x).toInt().coerceAtLeast(1))
    val m = measurer.measure(label, styles.reference, constraints = room)
    val box = Size(m.size.width + 2 * pad.x, m.size.height + 2 * pad.y)
    val place = labelPlace(y, box, LABEL_GAP.toPx() + dash, PlotEdges(a.left, a.right, a.bottom), curve)
    // Over the curve the ground lets it show through: the label stays at its line, the curve stays visible.
    val ground = if (place.overCurve) styles.labelGround.copy(alpha = OVER_CURVE_ALPHA) else styles.labelGround
    drawRoundRect(ground, place.at, box, CornerRadius(LABEL_CORNER.toPx()))
    drawText(m, topLeft = place.at + pad)
}

/** The plot's left and right edge and its bottom, above the date row. */
public class PlotEdges(public val left: Float, public val right: Float, public val bottom: Float)

/** Where the label's box stands; [overCurve] when no place beside the line was free of the curve. */
public class LabelPlace(public val at: Offset, public val overCurve: Boolean)

/**
 * The purchase price label's place for a line at [line]: above on the right, else below, else the same on the
 * left; [clear] apart from the line. Below never reaches into the date row: a label there hid the ticks.
 */
public fun labelPlace(line: Float, box: Size, clear: Float, plot: PlotEdges, curve: List<Offset>): LabelPlace {
    val tops = listOf(line - clear - box.height, line + clear).filter { it >= 0f && it + box.height <= plot.bottom }
    val lefts = listOf(plot.right - box.width, plot.left + clear)
    val places = lefts.flatMap { l -> tops.map { t -> Offset(l, t) } }
    val free = places.firstOrNull { !crosses(curve, it, box) }
    val at = free ?: places.firstOrNull() ?: Offset(plot.right - box.width, (line - clear - box.height).coerceAtLeast(0f))
    return LabelPlace(at, overCurve = free == null)
}

/** Whether the polyline passes through the box: a sample inside it, or two neighbours on opposite sides. */
private fun crosses(curve: List<Offset>, at: Offset, box: Size): Boolean {
    val xs = (listOf(at.x, at.x + box.width) + curve.map { it.x }.filter { it > at.x && it < at.x + box.width }).sorted()
    val sides = xs.mapNotNull { x -> curveY(curve, x) }.map { y -> if (y < at.y) -1 else if (y > at.y + box.height) 1 else 0 }
    return 0 in sides || sides.zipWithNext().any { (p, q) -> p != q }
}

/** The polyline's y at [x], null outside its span. */
private fun curveY(curve: List<Offset>, x: Float): Float? {
    val i = curve.indexOfFirst { it.x >= x }
    return when {
        i < 0 -> null
        i == 0 -> curve[0].y.takeIf { curve[0].x == x }
        else -> {
            val p = curve[i - 1]
            val q = curve[i]
            p.y + (q.y - p.y) * (x - p.x) / (q.x - p.x)
        }
    }
}

private val AXIS_GAP = 6.dp
private val LABEL_GAP = 3.dp
private val LABEL_PAD_X = 4.dp
private val LABEL_PAD_Y = 1.dp
private val LABEL_CORNER = 4.dp
private const val OVER_CURVE_ALPHA = 0.8f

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
