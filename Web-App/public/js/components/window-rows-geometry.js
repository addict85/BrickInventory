// Where the rows of a windowed list lie: rows of entries, their offsets, the measured row heights and how far
// one frame draws.

/** @typedef {import('./windowed-rows.js').Win} Win */

/** @param {Win} w */
export const drawn = w =>
  /** @type {HTMLElement[]} */ ([...w.container.children].filter(e => e.hasAttribute('data-win')));

/** @param {Win} w */
export const rowCount = w => w.rowStart.length - 1;

/** The row entry i starts or lies in; `count` maps past the last row. @param {Win} w @param {number} i */
export const rowFrom = (w, i) => (i >= w.count ? rowCount(w) : (w.rowOf[i] ?? 0));

/** The row after the last of entries [.., i). @param {Win} w @param {number} i */
export const rowAfter = (w, i) => (i <= 0 ? 0 : (w.rowOf[i - 1] ?? 0) + 1);

/** px from the first row to the top of row u. @param {Win} w @param {number} u */
export function offset(w, u) {
  const full = w.fullBefore[u] ?? 0;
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
  const fullRows = (w.fullBefore[r1] ?? 0) - (w.fullBefore[r0] ?? 0);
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

/** Rows [u0, u1) cut to `step` entries beyond what is drawn; `more` when a further frame has to follow. A band
 * the screen shows outside that reach (a jump) is drawn at once. @param {Win} w @param {{ u0: number, u1: number }} band
 * @param {import('./windowed-rows.js').Geometry} g @param {number} step */
export function stepped(w, { u0, u1 }, { origin, lo, hi }, step) {
  if (!w.buffered || w.to <= w.from) return { u0, u1, more: false };
  const rows = rowCount(w);
  const reach0 = rowFrom(w, Math.max(0, w.from - step));
  const reach1 = rowAfter(w, Math.min(w.count, w.to + step));
  const seen0 = Math.min(rows, Math.max(0, rowAt(w, lo - origin)));
  const seen1 = Math.min(rows, Math.max(0, rowAt(w, hi - origin) + 1));
  const s0 = Math.max(u0, reach0);
  const s1 = Math.min(u1, reach1);
  if (seen0 < reach0 || seen1 > reach1 || s0 >= s1) return { u0, u1, more: false };
  return { u0: s0, u1: s1, more: s0 !== u0 || s1 !== u1 };
}
