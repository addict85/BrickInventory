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

/** Whether row u holds one full-width entry. @param {Win} w @param {number} u */
const isFull = (w, u) => (w.fullBefore[u + 1] ?? 0) > (w.fullBefore[u] ?? 0);

/** px from the first row to the top of row u: measured heights where a row was drawn before, the estimate
 * for the others. @param {Win} w @param {number} u */
export function offset(w, u) {
  if (!w.tops) {
    w.tops = [0];
    for (let r = 0, y = 0; r < rowCount(w); r++) {
      y += w.known[r] ?? (isFull(w, r) ? w.unitFull : w.unit);
      w.tops.push(y);
    }
  }
  return w.tops[Math.min(u, w.tops.length - 1)] ?? 0;
}

/** Forgets the measured heights when the width or the column count changed: the rows wrap anew.
 * @param {Win} w @param {number} cols */
export function refit(w, cols) {
  const width = w.container.clientWidth;
  if (width === w.width && cols === w.cols) return;
  w.width = width;
  w.known = [];
  w.tops = null;
  w.estimated = false;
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

/** Margins and gap that belong to a row beside its box. One element stands for all of its kind: a style read
 * per tile would cost a frame. @param {Win} w @param {HTMLElement | undefined} el */
function around(w, el) {
  if (!el) return 0;
  const below = cssPx(el, 'marginBottom');
  return w.asRows ? below : cssPx(el, 'marginTop') + below + cssPx(w.container, 'rowGap');
}

/** Height of each drawn row as laid out now. @param {Win} w @param {HTMLElement[]} d @returns {Map<number, number>} */
function rowHeights(w, d) {
  /** @type {Map<number, { top: number, bottom: number }>} */
  const boxes = new Map();
  for (const el of d) {
    const u = rowFrom(w, Number(el.dataset.win));
    const { top, bottom } = el.getBoundingClientRect();
    const box = boxes.get(u);
    if (box) box.bottom = Math.max(box.bottom, bottom);
    else boxes.set(u, { top, bottom });
  }
  const wide = (/** @type {HTMLElement} */ el) => isFull(w, rowFrom(w, Number(el.dataset.win)));
  const full = around(w, d.find(wide));
  const tile = around(
    w,
    d.find(el => !wide(el)),
  );
  return new Map([...boxes].map(([u, { top, bottom }]) => [u, bottom - top + (isFull(w, u) ? full : tile)]));
}

/** @param {number[]} list @param {number} fallback */
const mean = (list, fallback) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : fallback);

/** Keeps the height of every drawn row. A spacer built from the average of the drawn rows moved the page by
 * hundreds of px whenever other rows were drawn, which drew other rows again: the list trembled for ever.
 * The estimate for rows never drawn therefore changes only while none of them stands above. @param {Win} w */
export function measure(w) {
  const rows = [...rowHeights(w, drawn(w))].filter(([, h]) => h > 0);
  if (!rows.length) return;
  for (const [u, h] of rows) {
    if (w.known[u] === h) continue;
    w.known[u] = h;
    w.tops = null;
  }
  if (w.estimated && w.from > 0) return;
  const of = (/** @type {boolean} */ full) => rows.filter(([u]) => isFull(w, u) === full).map(([, h]) => h);
  w.unit = mean(of(false), w.unit);
  w.unitFull = mean(of(true), w.unitFull);
  w.estimated = true;
  w.tops = null;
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
