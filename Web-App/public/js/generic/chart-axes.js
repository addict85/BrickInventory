/** Axes, labels and reference lines shared by every chart: tick division, amounts, wrapped
 * legends. One place, so the price history and the value curve measure alike. */
import { accountCurrency } from '../core/state.js';
import { locale, tRaw } from '../../i18n.js';
import { html } from '../core/escaping.js';

/**
 * Width of the chart in pixels: the viewBox gets the width of the container, so that a font of 12
 * units is also 12 px on the phone (before: 700 units on 390 px, i.e. about 5 px). Without layout
 * (jsdom) 700.
 * @param {Element|null} el
 */
export function chartWidth(el, fallback = 700) {
  const b = Math.round(el?.clientWidth || 0);
  return b > 0 ? Math.max(220, Math.min(2400, b)) : fallback;
}

/**
 * The page's font enlargement (200 % → 2). Font and margins of the charts grow with it; the width
 * stays that of the container, otherwise the whole picture would shrink instead of giving the font more room.
 */
export function fontFactor() {
  const root =
    typeof getComputedStyle === 'function' && typeof document !== 'undefined'
      ? parseFloat(getComputedStyle(document.documentElement).fontSize)
      : 16;
  return Math.min(3, Math.max(1, (root || 16) / 16));
}

/**
 * Room on the left for the amounts of the y axis: as wide as the longest one, not fixed.
 * @param {Split} division
 * @param {string} cur
 * @param {number} fs
 */
function axesEdge(division, cur, fs) {
  const step = division.values.length > 1 ? division.values[1] - division.values[0] : 1;
  const longest = Math.max(...division.values.map(v => axesAmount(v, step, cur, fs >= 18).length));
  return Math.ceil(longest * fs * 0.62 + fs * 1.2);
}

/**
 * Left margin and position of the axis amounts. If less than a good half remained next to them for the curve
 * (phone, large font), the amounts state inside above their grid lines: otherwise at 320 px and
 * 200 % 15 px of curve would remain.
 * @param {Split} division
 * @param {string} cur
 * @param {number} fs
 * @param {number} W
 * @param {number} right
 */
export function axesSituation(division, cur, fs, W, right) {
  const border = axesEdge(division, cur, fs);
  const inside = W - border - right < Math.max(160, W * 0.55);
  return { inside, links: inside ? Math.round(fs * 0.5) : border };
}

// ── Chart axes ──────────────────────────────────────────────────────────────
// Values in steps of 1, 2 or 5 times a power of ten (nobody reads 4'219 / 4'441), time as a real
// axis instead of by index — otherwise a month would be as wide as a day.

/** Axis division: first and last tick, all values in between. @typedef {{ from: number, to: number, values: number[] }} Split */

/**
 * Division by 1-2-5 over [min, max] with at most about `target` ticks.
 * @param {number} min @param {number} max @param {number} [target]
 * @returns {Split}
 */
export function niceSplit(min, max, target = 5) {
  if (!(max > min)) {
    const d = Math.abs(max) * 0.1 || 1;
    min -= d;
    max += d;
  }
  const raw = (max - min) / Math.max(1, target - 1);
  const p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map(f => f * p).find(x => x >= raw * 0.999) ?? 10 * p;
  const from = Math.floor(min / step + 1e-9) * step,
    to = Math.ceil(max / step - 1e-9) * step;
  const values = [];
  for (let i = 0; from + i * step <= to + step / 2; i++) values.push(Number((from + i * step).toPrecision(12)));
  return { from, to, values: values };
}

/**
 * Point in time from "YYYY-MM-DD", "YYYY-MM", "YYYY-MM-DD HH" or ISO; otherwise NaN.
 * @param {string} s
 */
export function moment(s) {
  const t = String(s ?? '');
  const month = /^(\d{4})-(\d{2})$/.exec(t);
  if (month) return new Date(+month[1], +month[2] - 1, 1).getTime();
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}))?$/.exec(t);
  if (m) return new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 0)).getTime();
  return new Date(t).getTime();
}

/**
 * A label at the edge ends or begins there instead of sticking out halfway.
 * @param {number} x
 * @param {number} right
 */
function borderAnchor(x, right, f = 1) {
  return x > right - 28 * f ? 'end' : x < 28 * f ? 'start' : 'middle';
}

/**
 * Time axis: ticks whose label would touch the previous one are dropped (narrow and large font).
 * @param {{ x: number, text: string }[]} stripes
 * @param {number} y
 * @param {number} right
 * @param {number} f
 * @param {number} fs
 */
export function xLabel(stripes, y, right, f, fs) {
  let free = -Infinity;
  return stripes.map(({ x, text }) => {
    const anchor = borderAnchor(x, right, f),
      width = String(text).length * fs * 0.6;
    const links = anchor === 'start' ? x : anchor === 'end' ? x - width : x - width / 2;
    if (links < free) return '';
    free = links + width + 8 * f;
    return html`<text x="${x.toFixed(1)}" y="${y}" font-size="${fs}" fill="var(--mut)" text-anchor="${anchor}" font-family="inherit">${text}</text>`;
  });
}

// ── Shared parts of the two charts ──────────────────────────────────────────
// Price history and value chart share axes, cost basis line and crosshair, so that the same quantity looks
// the same in both and is operated the same way.

/**
 * Amount on the y axis: with currency, decimal places only for steps below 1.
 * @param {number} v
 * @param {number} step
 * @param {string} cur
 */
export function axesAmount(v, step, cur, short = false) {
  // With a large font thousands are abbreviated: "2 600 €" took half the width on the phone.
  if (short && step >= 100 && Math.abs(v) >= 1000) {
    const char =
      new Intl.NumberFormat(locale(), { style: 'currency', currency: cur || accountCurrency || 'EUR' })
        .formatToParts(0)
        .find(p => p.type === 'currency')?.value || cur;
    return tRaw('chart.thousand', {
      number: new Intl.NumberFormat(locale(), { maximumFractionDigits: 1 }).format(v / 1000),
      cur: char,
    });
  }
  const places = step > 0 && step < 1 ? 2 : 0;
  return new Intl.NumberFormat(locale(), {
    style: 'currency',
    currency: cur || accountCurrency || 'EUR',
    minimumFractionDigits: places,
    maximumFractionDigits: places,
  }).format(v);
}

/**
 * Grid and labels of the y axis. If it does not start at 0, it carries an axis break at the bottom: otherwise
 * a movement of 5 % would read as a doubling.
 * @param {Split} division
 * @param {number} min
 * @param {(v: number) => number} yOf
 * @param {number} links
 * @param {number} right
 * @param {number} top
 * @param {number} bottom
 * @param {string} cur
 */
export function yAxis(division, min, yOf, links, right, top, bottom, cur, f = 1, inside = false) {
  const step = division.values.length > 1 ? division.values[1] - division.values[0] : 1;
  const stripes = division.values
    .filter((/** @type {number} */ v) => v >= min)
    .map(v => {
      const y = yOf(v).toFixed(1);
      return html`${html`<line x1="${links}" y1="${y}" x2="${right}" y2="${y}" stroke="var(--mut)" stroke-opacity=".22" stroke-width="1"/>`}${inside ? '' : html`<text x="${links - 8 * f}" y="${(yOf(v) + 4 * f).toFixed(1)}" font-size="${12 * f}" fill="var(--mut)" text-anchor="end" font-family="inherit">${axesAmount(v, step, cur, f >= 1.5)}</text>`}`;
    });
  const axis = html`<line x1="${links}" y1="${top}" x2="${links}" y2="${bottom}" stroke="var(--mut)" stroke-width="1"/>`;
  const fraction =
    min > 0
      ? html`<g class="axis-break"><rect x="${links - 6}" y="${bottom - 12}" width="12" height="7" fill="var(--sur)"/>
        <path d="M${links - 6},${bottom - 9} l12,-4 M${links - 6},${bottom - 4} l12,-4" stroke="var(--mut)" stroke-width="1.2" fill="none"/></g>`
      : '';
  return html`${stripes}${axis}${fraction}`;
}

/**
 * The amounts inside (axesSituation): only the lowest and highest line, drawn after the curve and with a border in
 * the card color; none where the label of a reference line stands (`avoid`, y values).
 * @param {Split} division
 * @param {number} min
 * @param {(v: number) => number} yOf
 * @param {number} links
 * @param {string} cur
 * @param {number} f
 * @param {number[]} [avoid]
 */
export function yAmountsInner(division, min, yOf, links, cur, f, avoid = []) {
  const step = division.values.length > 1 ? division.values[1] - division.values[0] : 1;
  const values = division.values.filter((/** @type {number} */ v) => v >= min);
  return [values[0], values[values.length - 1]]
    .filter((v, i, a) => a.indexOf(v) === i)
    .filter(v => avoid.every(y => Math.abs(yOf(v) - y) > 30 * f))
    .map(
      v =>
        html`<text x="${links + 4 * f}" y="${(yOf(v) - 5 * f).toFixed(1)}" font-size="${12 * f}" fill="var(--mut)" font-family="inherit"
      paint-order="stroke" stroke="var(--sur)" stroke-width="${4 * f}" stroke-linejoin="round">${axesAmount(v, step, cur, f >= 1.5)}</text>`,
    );
}

/**
 * Lines for a label in `space` px. 0.68 em per character: with 0.62 a label like "purchase price 205.00 €"
 * fit into one line by calculation and was cut off on the left.
 * @param {string} text @param {number} space @param {number} f
 */
function wrap(text, space, f) {
  const char = 12 * f * 0.68;
  /** @type {string[]} */
  const rows = [];
  for (const word of String(text).split(' ')) {
    const row = rows.length ? rows[rows.length - 1] + ' ' + word : word;
    if (rows.length && row.length * char <= space) rows[rows.length - 1] = row;
    else rows.push(word);
  }
  return rows;
}

/**
 * Labels of reference lines that would wrap inside the picture state below the chart: multi-line they lay
 * over the curve and end point. `height` is the room the chart adds at the bottom for them.
 * @param {{ text: string, color: string }[]} entries @param {number} W @param {number} f
 */
export function referenceLegend(entries, W, f) {
  let y = 0;
  const parts = entries.map(e => {
    const rows = wrap(e.text, W - 8 - 22 * f, f);
    const top = y;
    y += rows.length * 14 * f + 4 * f;
    return { e, rows, top };
  });
  /** @param {number} start top edge of the area */
  const svg = start =>
    parts.map(({ e, rows, top }) => {
      const b = start + top + 12 * f,
        x = 4 + 22 * f;
      const tspans = rows.map((row, i) => (i ? html`<tspan x="${x}" dy="${14 * f}">${row}</tspan>` : row));
      return html`<g data-legend="basis"><line x1="4" y1="${(b - 4 * f).toFixed(1)}" x2="${4 + 16 * f}" y2="${(b - 4 * f).toFixed(1)}" stroke="${e.color}" stroke-width="1.5" stroke-dasharray="6 4"/>
      <text x="${x}" y="${b.toFixed(1)}" font-size="${12 * f}" font-weight="600" fill="var(--txt)" font-family="inherit">${tspans}</text></g>`;
    });
  return { height: parts.length ? y + 6 * f : 0, svg };
}

/** Does the label of a reference line fit into one line above the area? @param {string} text @param {number} links @param {number} right @param {number} f */
export const inImage = (text, links, right, f) => wrap(text, right - links - 8, f).length === 1;

/**
 * Horizontal, dashed reference line (cost basis, purchase price) with a label at the right end. `endY` is
 * the height of the curve there: if the text would lie on it, it stands on the other side of the line.
 * @param {number} value
 * @param {(v: number) => number} yOf
 * @param {number} links
 * @param {number} right
 * @param {string} text
 * @param {string} [color]
 */
export function referenceLine(
  value,
  yOf,
  links,
  right,
  text,
  color = 'var(--txt)',
  /** @type {number | null} */ endY = null,
  /** @type {number} */ f = 1,
  /** @type {number} */ bottom = Infinity,
) {
  const y = yOf(value);
  const line = html`<line x1="${links}" y1="${y.toFixed(1)}" x2="${right}" y2="${y.toFixed(1)}" stroke="${color}" stroke-width="1.5" stroke-dasharray="6 4"/>`;
  if (!text) return html`<g class="cost-basis-line">${line}</g>`;
  const rows = wrap(text, right - links - 8, f);
  const height = 14 * f * (rows.length - 1);
  // Above the line, unless the curve ends there or there is no room at the top (line at the top edge).
  const topNoSpace = y - 6 * f - height - 12 * f < 0; // 12 px per factor: the ascender of the font
  // Below only if there is room there: two lines at the bottom edge would otherwise run out of the chart.
  const below =
    (endY != null && endY < y && y - endY < 26 * f + height && y + 16 * f + height + 4 * f <= bottom) || topNoSpace;
  const first = below ? y + 16 * f : y - 6 * f - height;
  const tspans = rows.map((row, i) => (i ? html`<tspan x="${right - 4}" dy="${14 * f}">${row}</tspan>` : row));
  return html`<g class="cost-basis-line">${line}
    <text x="${right - 4}" y="${first.toFixed(1)}" font-size="${12 * f}" font-weight="600" fill="var(--txt)" text-anchor="end" font-family="inherit"
      paint-order="stroke" stroke="var(--sur)" stroke-width="4" stroke-linejoin="round">${tspans}</text></g>`;
}
