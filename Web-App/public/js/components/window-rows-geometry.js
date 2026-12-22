// Where the rows of a windowed list lie: rows of entries, their offsets and the measured row heights.

/** @typedef {import('./windowed-rows.js').Win} Win */

/** @param {Win} w */
export const drawn = w =>
  /** @type {HTMLElement[]} */ ([...w.container.children].filter(e => e.hasAttribute('data-win')));

/** @param {Win} w */
export const rowCount = w => w.rowStart.length - 1;

/** The row entry i starts or lies in; `count` maps past the last row. @param {Win} w @param {number} i */
export const rowFrom = (w, i) => (i >= w.count ? rowCount(w) : /** @type {number} */ (w.rowOf[i]));

/** The row after the last of entries [.., i). @param {Win} w @param {number} i */
export const rowAfter = (w, i) => (i <= 0 ? 0 : /** @type {number} */ (w.rowOf[i - 1]) + 1);

/** px from the first row to the top of row u. @param {Win} w @param {number} u */
export function offset(w, u) {
  const full = /** @type {number} */ (w.fullBefore[u]);
  return full * w.unitFull + (u - full) * w.unit;
}

/** The row lying at px from the first row's top. @param {Win} w @param {number} px */
export function rowAt(w, px) {
  let lo = 0;
  let hi = rowCount(w);
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (offset(w, mid) <= px) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** Tiles per visual row as laid out now; a table has one entry per row. @param {Win} w */
export function columns(w) {
  if (w.asRows) return 1;
  return Math.max(1, getComputedStyle(w.container).gridTemplateColumns.split(' ').filter(Boolean).length);
}

/** @param {Element} el @param {'marginTop' | 'marginBottom' | 'rowGap'} prop */
export const cssPx = (el, prop) => parseFloat(getComputedStyle(el)[prop]) || 0;

/** Average heights of a tile row and of a full-width row, from what is drawn. @param {Win} w */
export function measure(w) {
  const d = drawn(w);
  const first = d[0];
  const last = d.at(-1);
  if (!first || !last) return;
  // The gap after the last drawn row belongs to it as well (grid gap, or the cards' margin on a phone).
  const gap = w.asRows ? cssPx(first, 'marginBottom') : cssPx(w.container, 'rowGap');
  const margins = (/** @type {Element} */ el) => (w.asRows ? 0 : cssPx(el, 'marginTop') + cssPx(el, 'marginBottom'));
  const r0 = rowFrom(w, w.from);
  const r1 = rowAfter(w, w.to);
  const fullRows = /** @type {number} */ (w.fullBefore[r1]) - /** @type {number} */ (w.fullBefore[r0]);
  let fullPx = 0;
  if (fullRows) {
    const wide = d.filter(el => w.spec.fullWidth?.(Number(el.dataset.win)));
    for (const el of wide) fullPx += el.getBoundingClientRect().height + margins(el) + gap;
    if (wide.length) w.unitFull = fullPx / wide.length;
    fullPx = fullRows * w.unitFull;
  }
  const h =
    last.getBoundingClientRect().bottom +
    (w.asRows ? 0 : cssPx(last, 'marginBottom')) -
    (first.getBoundingClientRect().top - (w.asRows ? 0 : cssPx(first, 'marginTop'))) +
    gap;
  const rows = r1 - r0 - fullRows;
  if (h - fullPx > 0 && rows > 0) w.unit = (h - fullPx) / rows;
}
