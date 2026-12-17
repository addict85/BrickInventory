/** The value curve of the finances: one line of the portfolio value over time with the purchase
 * cost as reference. Apart from the price history because its axes and summary differ. */
import { accountCurrency } from '../core/state.js';
import { fmtDate, fmtN } from '../generic/format.js';
import { LANG, languageLocale, tRaw } from '../../i18n.js';
import { html } from '../core/escaping.js';
import { crosshairParts } from '../generic/crosshair.js';
import {
  axesAmount,
  axesSituation,
  fontFactor,
  inImage,
  referenceLegend,
  referenceLine,
  xLabel,
} from '../generic/chart-axes.js';
/** @typedef {import('../generic/chart-axes.js').Split} Split */

/** The text alternative of the value curve. @param {(i: number) => string | undefined} when
 * @param {number[]} vals @param {string} cur @param {string} costLine @param {number} min */
function portfolioSummary(when, vals, cur, costLine, min) {
  const n = vals.length;
  return [
    tRaw('finance.chart.summary', {
      title: tRaw('finance.chart.label'),
      from: when(0),
      to: when(n - 1),
      start: fmtN(vals[0], cur),
      end: fmtN(vals[n - 1], cur),
    }),
    costLine,
    min > 0 ? tRaw('chart.axis_from', { value: fmtN(min, cur) }) : '',
    tRaw('chart.keys'),
  ]
    .filter(Boolean)
    .join('. ');
}

/** Sizes of the value curve: margins, legend below the image when the reference text does not fit in it.
 * @param {Split} division the server's y ticks, only measured here @param {string} cur @param {number} width
 * @param {string} referenceText */
function portfolioLayout(division, cur, width, referenceText) {
  const f = fontFactor(),
    fs = 12 * f;
  const W = width,
    situation = axesSituation(division, cur, fs, W, 16 * f);
  const PAD = {
    l: situation.links,
    r: situation.inside ? 6 * f : 16 * f,
    t: situation.inside ? 24 * f : 14 * f,
    b: 32 * f,
  };
  const legendBelow = !!referenceText && !inImage(referenceText, PAD.l, W - PAD.r, f);
  const refLegend = referenceLegend(legendBelow ? [{ text: referenceText, color: 'var(--txt)' }] : [], W, f);
  const hCurve = Math.round(180 * (1 + (f - 1) * 0.6)),
    H = hCurve + refLegend.height;
  PAD.b += refLegend.height;
  const iw = W - PAD.l - PAD.r,
    ih = H - PAD.t - PAD.b,
    bottom = PAD.t + ih;

  return { f, fs, W, situation, PAD, referenceText, legendBelow, refLegend, hCurve, H, iw, ih, bottom };
}

/** A tick's day in the page's language: digits by day in German like every date in the text, month and
 * year beyond three months. @param {string} date @param {string} kind */
function tickText(date, kind) {
  const d = new Date(`${date}T00:00:00`);
  const o =
    kind === 'month'
      ? { month: 'short', year: 'numeric' }
      : LANG === 'en'
        ? { day: 'numeric', month: 'short' }
        : { day: '2-digit', month: '2-digit' };
  return new Intl.DateTimeFormat(languageLocale(), /** @type {Intl.DateTimeFormatOptions} */ (o)).format(d);
}

/**
 * The value curve exactly as the server placed it: points, ticks on both axes and the cost basis line in
 * fractions of the area (0 left/bottom, 1 right/top). Nothing is scaled here, so the app draws the same.
 * @param {import('../../../frontend-types/contract').FinanceOverviewResponse['chart']} chart
 * @param {number} [width] @param {string} [cur]
 */
export function portfolioChartSVG(chart, width = 700, cur = accountCurrency) {
  const pts = chart.points;
  const vals = pts.map(p => p.value);
  const ticks = chart.y_ticks.map(t => t.value);
  const division = { from: ticks[0] ?? 0, to: ticks[ticks.length - 1] ?? 0, values: ticks };
  const ref = chart.reference_line;
  const refText = ref ? `${tRaw('finance.chart.purchase_price')} ${fmtN(ref.value, cur)}` : '';
  const { f, fs, W, situation, PAD, legendBelow, refLegend, hCurve, H, iw, ih, bottom } = portfolioLayout(
    division,
    cur,
    width,
    refText,
  );
  const color = 'var(--chart-value, var(--chart-new))';
  const xAt = (/** @type {number} */ frac) => PAD.l + frac * iw;
  const yAt = (/** @type {number} */ frac) => PAD.t + ih - frac * ih;
  const n = pts.length;
  const line = pts.map(p => `${xAt(p.x_frac).toFixed(1)},${yAt(p.y_frac).toFixed(1)}`).join(' ');
  const area = `${xAt(pts[0].x_frac).toFixed(1)},${bottom} ${line} ${xAt(pts[n - 1].x_frac).toFixed(1)},${bottom}`;
  const step = ticks.length > 1 ? ticks[1] - ticks[0] : 1;
  const grid = chart.y_ticks.map(t => {
    const y = yAt(t.frac).toFixed(1);
    return html`${html`<line x1="${PAD.l}" y1="${y}" x2="${W - PAD.r}" y2="${y}" stroke="var(--mut)" stroke-opacity=".22" stroke-width="1"/>`}${situation.inside ? '' : html`<text x="${PAD.l - 8 * f}" y="${(yAt(t.frac) + 4 * f).toFixed(1)}" font-size="${fs}" fill="var(--mut)" text-anchor="end" font-family="inherit">${axesAmount(t.value, step, cur, f >= 1.5)}</text>`}`;
  });
  const lo = division.from;
  const axisBreak =
    lo > 0
      ? html`<g class="axis-break"><rect x="${PAD.l - 6}" y="${bottom - 12}" width="12" height="7" fill="var(--sur)"/>
        <path d="M${PAD.l - 6},${bottom - 9} l12,-4 M${PAD.l - 6},${bottom - 4} l12,-4" stroke="var(--mut)" stroke-width="1.2" fill="none"/></g>`
      : '';
  const yAxisLine = html`<line x1="${PAD.l}" y1="${PAD.t}" x2="${PAD.l}" y2="${bottom}" stroke="var(--mut)" stroke-width="1"/>`;
  const inner = situation.inside
    ? [chart.y_ticks[0], chart.y_ticks[chart.y_ticks.length - 1]]
        .filter((t, i, a) => t && a.indexOf(t) === i)
        .filter(t => !ref || Math.abs(yAt(t.frac) - yAt(ref.frac)) > 30 * f)
        .map(
          t =>
            html`<text x="${PAD.l + 4 * f}" y="${(yAt(t.frac) - 5 * f).toFixed(1)}" font-size="${fs}" fill="var(--mut)" font-family="inherit"
      paint-order="stroke" stroke="var(--sur)" stroke-width="${4 * f}" stroke-linejoin="round">${axesAmount(t.value, step, cur, f >= 1.5)}</text>`,
        )
    : '';
  const xLabels = xLabel(
    chart.x_ticks.map(t => ({ x: xAt(t.x_frac), text: tickText(t.date, t.label_kind) })),
    hCurve - 8 * f,
    W - PAD.r,
    f,
    fs,
  );
  const last = pts[n - 1];
  const dot = html`<circle cx="${xAt(last.x_frac).toFixed(1)}" cy="${yAt(last.y_frac).toFixed(1)}" r="${4 * f}" fill="${color}" stroke="var(--sur)" stroke-width="1.5"/>`;
  const refLine = ref
    ? referenceLine(
        ref.value,
        () => yAt(ref.frac),
        PAD.l,
        W - PAD.r,
        legendBelow ? '' : refText,
        'var(--txt)',
        yAt(last.y_frac),
        f,
        hCurve,
      )
    : '';
  const when = (/** @type {number} */ i) => fmtDate(pts[i].date);
  const fk = crosshairParts(
    pts.map((p, i) => ({
      x: +xAt(p.x_frac).toFixed(1),
      y: [+yAt(p.y_frac).toFixed(1)],
      t: [when(i), fmtN(p.value, cur)],
    })),
    [color],
    PAD.t,
    bottom,
    f,
  );
  const summary = portfolioSummary(when, vals, cur, refText, lo);
  return html`<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" class="chart chart-value" role="img" aria-label="${summary}" data-surface="${iw.toFixed(0)}"${fk.attr}>
  <defs><linearGradient id="pcg" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0%" stop-color="${color}" stop-opacity=".15"/>
    <stop offset="100%" stop-color="${color}" stop-opacity="0"/>
  </linearGradient></defs>
  ${grid}${yAxisLine}${axisBreak}${xLabels}
  <polygon points="${area}" fill="url(#pcg)"/>
  <polyline points="${line}" fill="none" stroke="${color}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>
  ${refLine}${dot}${refLegend.svg(hCurve)}
  ${inner}
  ${fk.svg}
</svg>`;
}

/** Empty state of the value chart. */
export function chartEmpty() {
  return html`<div class="chart-empty" role="status"><strong>${tRaw('finance.chart.too_few_title')}</strong><span>${tRaw('finance.chart.too_few_text')}</span></div>`;
}
