// Long lists draw only the entries near the visible band; a spacer above and below holds the height of
// the rest, so the scrollbar and the position stay true. Thousands of rows kept tens of thousands of
// nodes alive whether anyone scrolled there or not. Short lists draw everything (in-page search only
// finds drawn rows), and print always gets every entry.
import { insertHtml } from '../generic/dom.js';
import { viewState } from '../core/view-state.js';
import { cappedRows, entriesInBand } from './window-band.js';

/** Entries from which a list is windowed. */
export const WINDOW_FROM = 150;
/** Drawn beyond the visible band on each side (px): Tab, arrows and fast scrolling land on rows already there. */
const BUFFER = 900;
/** Entries drawn before anything can be measured (hidden tab, no layout). */
const FIRST = 40;
/** A focused entry this close outside the band stays drawn; further away it would pin a huge range. */
const KEEP_FOCUS = 200;
/** Entries drawn at most, however tall the screen or small the rows: the list's share of the page stays bounded. */
const MAX_DRAWN = 300;

/**
 * @typedef {{
 *   container: HTMLElement,
 *   count: number,
 *   render: (from: number, to: number) => import('../core/escaping.js').Markup,
 *   rowsOf?: (i: number) => number,
 *   fullWidth?: (i: number) => boolean,
 *   estimate?: number,
 *   estimateFull?: number,
 *   inserted?: () => void,
 *   onRange?: (first: number, last: number) => void,
 * }} WindowSpec
 * container: a tbody (rows) or a grid (tiles); `rowsOf` says how many elements entry i draws (default 1),
 * `fullWidth` marks a grid entry that spans a row of its own (a group header), `estimate` and
 * `estimateFull` the px per tile row and per full-width row before the first measurement, `inserted` runs
 * after new markup went in, `onRange` with the first and last entry in view after every scroll step.
 */
/**
 * @typedef {{
 *   spec: WindowSpec, container: HTMLElement, table: HTMLTableElement | null, asRows: boolean,
 *   rowsOf: (i: number) => number, count: number, from: number, to: number, all: boolean, unit: number,
 *   unitFull: number, cols: number, top: HTMLElement | null, bottom: HTMLElement | null, before: number[],
 *   rowOf: number[], rowStart: number[], fullBefore: number[], observer: ResizeObserver | null,
 * }} Win
 * rowOf: the visual row of each entry; rowStart: the first entry of each row (and `count` at the end);
 * fullBefore: full-width rows before each row, so a row's offset is a sum of two products.
 */
/** @typedef {{ grow: (count: number) => void, showAll: () => void, connected: () => boolean, scrollToEntry: (i: number) => void, firstInView: () => number }} Windowed */

const windowsState = viewState(() => ({
  /** @type {Set<Win>} */
  live: new Set(),
  scheduled: false,
  printing: false,
}));

function schedule() {
  if (windowsState.scheduled || windowsState.printing) return;
  windowsState.scheduled = true;
  requestAnimationFrame(() => {
    windowsState.scheduled = false;
    for (const w of windowsState.live) update(w);
  });
}

if (typeof document !== 'undefined') {
  // Capture: scroll does not bubble, and the table may scroll in its own box (.tw) instead of the page.
  document.addEventListener('scroll', schedule, { capture: true, passive: true });
  window.addEventListener('resize', schedule, { passive: true });
  window.addEventListener('beforeprint', () => {
    windowsState.printing = true;
    for (const w of windowsState.live) if (active(w)) apply(w, 0, w.count);
  });
  window.addEventListener('afterprint', () => {
    windowsState.printing = false;
    schedule();
  });
}

/** @param {Win} w */
const active = w => !w.all && w.count >= WINDOW_FROM;
/** @param {Win} w */
const drawn = w => /** @type {HTMLElement[]} */ ([...w.container.children].filter(e => e.hasAttribute('data-win')));

/** The band of the viewport the element can show: every clipping ancestor narrows it. @param {Element} el */
function visibleBand(el) {
  let lo = 0;
  let hi = window.innerHeight;
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    if (getComputedStyle(p).overflowY === 'visible') continue;
    const r = p.getBoundingClientRect();
    lo = Math.max(lo, r.top);
    hi = Math.min(hi, r.bottom);
  }
  return { lo, hi };
}

/** Table rows before each entry, for aria-rowindex. @param {Win} w */
function countRows(w) {
  w.before = [0];
  for (let i = 0; i < w.count; i++) w.before.push(/** @type {number} */ (w.before[i]) + w.rowsOf(i));
}

/** aria-rowcount and -rowindex: a screen reader names a row's place in the whole table, not in the drawn part.
 * @param {Win} w */
function labelTable(w) {
  const table = w.table;
  if (!table || !active(w)) return;
  const head = table.tHead?.rows.length ?? 0;
  const body = /** @type {number} */ (w.before[w.count]);
  table.setAttribute('aria-rowcount', String(head + body + (table.tFoot?.rows.length ?? 0)));
  [...(table.tHead?.rows ?? [])].forEach((r, k) => {
    r.setAttribute('aria-rowindex', String(k + 1));
  });
  [...(table.tFoot?.rows ?? [])].forEach((r, k) => {
    r.setAttribute('aria-rowindex', String(head + body + k + 1));
  });
  for (const r of drawn(w)) label(w, r);
}
/** @param {Win} w @param {HTMLElement} r */
function label(w, r) {
  if (!w.table || !active(w)) return;
  const head = w.table.tHead?.rows.length ?? 0;
  const before = /** @type {number} */ (w.before[Number(r.dataset.win)]);
  r.setAttribute('aria-rowindex', String(head + before + Number(r.dataset.winPart || 0) + 1));
}

/** Marks the elements of entries [a, b) from `el` on with their entry. @param {Win} w @param {HTMLElement | null} el @param {number} a @param {number} b */
function tag(w, el, a, b) {
  for (let i = a; i < b; i++)
    for (let k = 0, n = w.rowsOf(i); k < n && el; k++, el = /** @type {HTMLElement | null} */ (el.nextElementSibling)) {
      el.dataset.win = String(i);
      if (k) el.dataset.winPart = String(k);
      label(w, el);
    }
}

/** Draws entries [a, b) at the start or the end of what is drawn. @param {Win} w @param {number} a @param {number} b @param {boolean} atStart */
function insert(w, a, b, atStart) {
  if (a >= b) return;
  const prev = atStart ? w.top : (drawn(w).at(-1) ?? w.top);
  const markup = w.spec.render(a, b);
  if (atStart) insertHtml(w.top ?? w.container, w.top ? 'afterend' : 'afterbegin', markup);
  else insertHtml(w.bottom ?? w.container, w.bottom ? 'beforebegin' : 'beforeend', markup);
  tag(w, /** @type {HTMLElement | null} */ (prev ? prev.nextElementSibling : w.container.firstElementChild), a, b);
  // Rows added to a table already labelled get no phone labels from the observer (js/views/shell/mobile.js).
  if (w.table && typeof window.__bimLabelTables === 'function') window.__bimLabelTables(w.table);
  w.spec.inserted?.();
}

/** @param {Win} w @param {number} a @param {number} b */
function remove(w, a, b) {
  for (const el of drawn(w)) {
    const i = Number(el.dataset.win);
    if (i >= a && i < b) el.remove();
  }
}

/** Built as nodes: a spacer carries no markup, only a measured height. @param {Win} w */
function spacer(w) {
  const el = document.createElement(w.asRows ? 'tr' : 'div');
  el.className = 'win-spacer';
  el.setAttribute('aria-hidden', 'true');
  if (w.asRows) {
    const cell = document.createElement('td');
    cell.colSpan = [...(w.table?.tHead?.rows[0]?.cells ?? [])].reduce((n, c) => n + c.colSpan, 0) || 1;
    el.append(cell);
  }
  return el;
}

/** @param {Win} w */
function spacers(w) {
  if (w.top) return;
  w.top = spacer(w);
  w.bottom = spacer(w);
  w.container.prepend(w.top);
  w.container.append(w.bottom);
}

/** @param {Win} w @param {HTMLElement | null} el @param {number} px */
function height(w, el, px) {
  if (!el) return;
  const target = /** @type {HTMLElement} */ (w.asRows ? el.firstElementChild : el);
  const v = `${Math.max(0, Math.round(px))}px`;
  if (target.style.height !== v) target.style.height = v;
  el.hidden = v === '0px';
}

/** Visual rows as the grid lays them out: a full-width entry takes a row of its own and the tiles after it
 * start a new one (sparse auto-placement never fills the gap before it). @param {Win} w */
function layout(w) {
  const full = w.asRows ? null : w.spec.fullWidth;
  w.rowOf = [];
  w.rowStart = [];
  w.fullBefore = [0];
  let col = w.cols;
  for (let i = 0; i < w.count; i++) {
    const wide = !!full?.(i);
    if (wide || col >= w.cols) {
      w.rowStart.push(i);
      w.fullBefore.push(/** @type {number} */ (w.fullBefore.at(-1)) + (wide ? 1 : 0));
      col = wide ? w.cols : 0;
    }
    if (!wide) col++;
    w.rowOf.push(w.rowStart.length - 1);
  }
  w.rowStart.push(w.count);
}

/** @param {Win} w */
const rowCount = w => w.rowStart.length - 1;
/** The row entry i starts or lies in; `count` maps past the last row. @param {Win} w @param {number} i */
const rowFrom = (w, i) => (i >= w.count ? rowCount(w) : /** @type {number} */ (w.rowOf[i]));
/** The row after the last of entries [.., i). @param {Win} w @param {number} i */
const rowAfter = (w, i) => (i <= 0 ? 0 : /** @type {number} */ (w.rowOf[i - 1]) + 1);
/** px from the first row to the top of row u. @param {Win} w @param {number} u */
function offset(w, u) {
  const full = /** @type {number} */ (w.fullBefore[u]);
  return full * w.unitFull + (u - full) * w.unit;
}
/** The row lying at px from the first row's top. @param {Win} w @param {number} px */
function rowAt(w, px) {
  let lo = 0;
  let hi = rowCount(w);
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (offset(w, mid) <= px) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** @param {Win} w */
function heights(w) {
  height(w, w.top, offset(w, rowFrom(w, w.from)));
  height(w, w.bottom, offset(w, rowCount(w)) - offset(w, rowAfter(w, w.to)));
}

/** Tiles per visual row as laid out now; a table has one entry per row. @param {Win} w */
function columns(w) {
  if (w.asRows) return 1;
  return Math.max(1, getComputedStyle(w.container).gridTemplateColumns.split(' ').filter(Boolean).length);
}

/** Draws exactly entries [nf, nt), touching only the edges that change. @param {Win} w @param {number} nf @param {number} nt */
function apply(w, nf, nt) {
  if (nt <= w.from || nf >= w.to) {
    remove(w, w.from, w.to);
    w.from = w.to = nf;
    insert(w, nf, nt, false);
  } else {
    if (nf > w.from) remove(w, w.from, nf);
    if (nt < w.to) remove(w, nt, w.to);
    if (nf < w.from) insert(w, nf, w.from, true);
    if (nt > w.to) insert(w, w.to, nt, false);
  }
  w.from = nf;
  w.to = nt;
  heights(w);
}

/** @param {Element} el @param {'marginTop' | 'marginBottom' | 'rowGap'} prop */
const cssPx = (el, prop) => parseFloat(getComputedStyle(el)[prop]) || 0;

/** Average heights of a tile row and of a full-width row, from what is drawn. @param {Win} w */
function measure(w) {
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

/** Where the first row would stand on screen, from the first drawn entry. @param {Win} w */
function originOf(w) {
  const first = drawn(w)[0];
  return first
    ? first.getBoundingClientRect().top - (w.asRows ? 0 : cssPx(first, 'marginTop')) - offset(w, rowFrom(w, w.from))
    : w.container.getBoundingClientRect().top;
}

/** Visual rows [u0, u1) the band needs, at least FIRST entries; out of view, the nearest end.
 * @param {Win} w */
function wanted(w) {
  const origin = originOf(w);
  const { lo, hi } = visibleBand(w.container);
  const rows = rowCount(w);
  const clamp = (/** @type {number} */ u) => Math.min(rows, Math.max(0, u));
  let u0 = clamp(rowAt(w, lo - BUFFER - origin));
  let u1 = clamp(rowAt(w, hi + BUFFER - origin) + 1);
  if (hi + BUFFER - origin < 0) u1 = u0;
  while (u1 < rows && /** @type {number} */ (w.rowStart[u1]) - /** @type {number} */ (w.rowStart[u0]) < FIRST) u1++;
  while (u0 > 0 && /** @type {number} */ (w.rowStart[u1]) - /** @type {number} */ (w.rowStart[u0]) < FIRST) u0--;
  const band = keepFocus(w, u0, u1);
  return cappedRows(w.rowStart, band.u0, band.u1, rowAt(w, (lo + hi) / 2 - origin), MAX_DRAWN);
}

/** The first and last entry the band shows, from the row offsets (no layout of undrawn rows needed).
 * @param {Win} w @returns {[number, number]} */
function inView(w) {
  if (!active(w)) return entriesInBand(drawn(w), visibleBand(w.container));
  const origin = originOf(w);
  const { lo, hi } = visibleBand(w.container);
  const top = rowAt(w, Math.max(0, Math.max(lo, coveredTop()) - origin));
  const bottom = rowAt(w, Math.max(0, hi - origin - 1));
  const last = Math.min(w.count, /** @type {number} */ (w.rowStart[Math.min(rowCount(w), bottom + 1)])) - 1;
  return [/** @type {number} */ (w.rowStart[top]) ?? 0, Math.max(0, last)];
}

/** Where the sticky header and a bar below it end: what lies above is covered, not in view. */
function coveredTop() {
  let y = document.querySelector('header')?.getBoundingClientRect().bottom ?? 0;
  const nav = document.querySelector('nav')?.getBoundingClientRect();
  if (nav && nav.top <= y + 1 && nav.top < window.innerHeight / 2) y = Math.max(y, nav.bottom);
  return Math.max(0, y);
}

/** Scrolls the page so entry i stands at the top of the band, below the sticky header and bar. @param {Win} w @param {number} i */
function scrollToEntry(w, i) {
  const index = Math.max(0, Math.min(w.count - 1, i));
  const el = active(w) ? null : w.container.querySelector(`[data-win="${index}"]`);
  const top = el ? el.getBoundingClientRect().top : originOf(w) + offset(w, rowFrom(w, index));
  window.scrollTo({ top: top + window.scrollY - coveredTop(), behavior: 'instant' });
  if (active(w)) update(w);
}

/** The row holding the focus is not taken away under the keyboard. @param {Win} w @param {number} u0 @param {number} u1 */
function keepFocus(w, u0, u1) {
  const focused = document.activeElement?.closest('[data-win]');
  if (!(focused instanceof HTMLElement) || focused.parentElement !== w.container) return { u0, u1 };
  const fu = rowFrom(w, Number(focused.dataset.win));
  if (fu < u0 && u0 - fu < KEEP_FOCUS) u0 = fu;
  if (fu >= u1 && fu - u1 < KEEP_FOCUS) u1 = fu + 1;
  return { u0, u1 };
}

/** @param {Win} w */
function update(w) {
  if (!w.container.isConnected) {
    windowsState.live.delete(w);
    w.observer?.disconnect();
    return;
  }
  if (windowsState.printing || !w.container.getClientRects().length) return;
  if (!active(w)) {
    if (w.spec.onRange) w.spec.onRange(...inView(w));
    return;
  }
  const c = columns(w);
  if (c !== w.cols) {
    // Another column count moves every tile: start over from the row holding the entry at the top.
    w.cols = c;
    layout(w);
    const keep = /** @type {number} */ (w.rowStart[rowFrom(w, w.from)]);
    apply(w, keep, Math.min(w.count, keep + FIRST));
  }
  measure(w);
  const { u0, u1 } = wanted(w);
  apply(w, /** @type {number} */ (w.rowStart[u0]), /** @type {number} */ (w.rowStart[u1]));
  if (w.spec.onRange) w.spec.onRange(...inView(w));
}

/**
 * Draws `spec.count` entries into `spec.container`, windowed from WINDOW_FROM on.
 * @param {WindowSpec} spec @returns {Windowed}
 */
export function windowRows(spec) {
  const asRows = spec.container.tagName === 'TBODY';
  /** @type {Win} */
  const w = {
    spec,
    container: spec.container,
    table: asRows ? spec.container.closest('table') : null,
    asRows,
    rowsOf: spec.rowsOf ?? (() => 1),
    count: spec.count,
    from: 0,
    to: 0,
    all: false,
    unit: spec.estimate ?? 48,
    unitFull: spec.estimateFull ?? 48,
    cols: 1,
    top: null,
    bottom: null,
    before: [],
    rowOf: [],
    rowStart: [],
    fullBefore: [],
    observer: typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : null,
  };
  countRows(w);
  layout(w);
  if (active(w)) spacers(w);
  const first = active(w) ? Math.min(w.count, FIRST) : w.count;
  insert(w, 0, first, false);
  w.to = first;
  labelTable(w);
  heights(w);
  windowsState.live.add(w);
  // Also when a hidden section (filter, other tab) is shown again: no scroll event announces that.
  w.observer?.observe(w.container);
  w.container.addEventListener('bim:grid-edge', ev => edge(w, ev instanceof CustomEvent ? ev.detail : null));
  schedule();
  return {
    grow: n => grow(w, n),
    showAll: () => showAll(w),
    connected: () => w.container.isConnected,
    scrollToEntry: i => scrollToEntry(w, i),
    firstInView: () => inView(w)[0],
  };
}

/** Home or End in a tile grid (js/core/roving-grid.js): the end the focus goes to is drawn first, or the
 * key would stop at the last drawn tile. @param {Win} w @param {unknown} side */
function edge(w, side) {
  if (!active(w) || windowsState.printing) return;
  const rows = rowCount(w);
  const start = (/** @type {number} */ u) => /** @type {number} */ (w.rowStart[u]);
  let u0 = side === 'first' ? 0 : rows;
  let u1 = u0;
  while (u1 < rows && start(u1) - start(u0) < FIRST) u1++;
  while (u0 > 0 && start(u1) - start(u0) < FIRST) u0--;
  apply(w, start(u0), start(u1));
}

/** More entries arrived (a further server page); they are drawn once they come near. @param {Win} w @param {number} n */
function grow(w, n) {
  w.count = n;
  countRows(w);
  layout(w);
  if (!active(w)) {
    insert(w, w.to, n, false);
    w.to = n;
    return;
  }
  spacers(w);
  labelTable(w);
  heights(w);
  schedule();
}

/** Every entry, for good: in-page search finds them all. @param {Win} w */
function showAll(w) {
  w.all = true;
  insert(w, 0, w.from, true);
  insert(w, w.to, w.count, false);
  w.from = 0;
  w.to = w.count;
  w.top?.remove();
  w.bottom?.remove();
  w.top = w.bottom = null;
}

/**
 * Swaps one drawn element for fresh markup; the window's marks go along, or it would lose count.
 * @param {HTMLElement} old @param {import('../core/escaping.js').Markup} markup
 */
export function replaceDrawn(old, markup) {
  insertHtml(old, 'afterend', markup);
  const fresh = old.nextElementSibling;
  if (fresh)
    for (const a of ['data-win', 'data-win-part', 'aria-rowindex']) {
      const v = old.getAttribute(a);
      if (v !== null) fresh.setAttribute(a, v);
    }
  old.remove();
}
