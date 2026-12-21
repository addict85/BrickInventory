// Long lists draw only the entries near the visible band; a spacer above and below holds the height of
// the rest, so the scrollbar and the position stay true. Thousands of rows kept tens of thousands of
// nodes alive whether anyone scrolled there or not. Short lists draw everything (in-page search only
// finds drawn rows), and print always gets every entry.
import { insertHtml } from '../generic/dom.js';
import { viewState } from '../core/view-state.js';

/** Entries from which a list is windowed. */
export const WINDOW_FROM = 150;
/** Drawn beyond the visible band on each side (px): Tab, arrows and fast scrolling land on rows already there. */
const BUFFER = 900;
/** Entries drawn before anything can be measured (hidden tab, no layout). */
const FIRST = 40;
/** A focused entry this close outside the band stays drawn; further away it would pin a huge range. */
const KEEP_FOCUS = 200;

/**
 * @typedef {{
 *   container: HTMLElement,
 *   count: number,
 *   render: (from: number, to: number) => import('../core/escaping.js').Markup,
 *   rowsOf?: (i: number) => number,
 *   estimate?: number,
 *   inserted?: () => void,
 * }} WindowSpec
 * container: a tbody (rows) or a grid (tiles); `rowsOf` says how many elements entry i draws (default 1),
 * `estimate` the px per visual row before the first measurement, `inserted` runs after new markup went in.
 */
/**
 * @typedef {{
 *   spec: WindowSpec, container: HTMLElement, table: HTMLTableElement | null, asRows: boolean,
 *   rowsOf: (i: number) => number, count: number, from: number, to: number, all: boolean, unit: number,
 *   cols: number, top: HTMLElement | null, bottom: HTMLElement | null, before: number[],
 *   observer: ResizeObserver | null,
 * }} Win
 */
/** @typedef {{ grow: (count: number) => void, showAll: () => void, connected: () => boolean }} Windowed */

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

/** @param {Win} w */
function heights(w) {
  height(w, w.top, (w.from / w.cols) * w.unit);
  height(w, w.bottom, (Math.ceil(w.count / w.cols) - Math.ceil(w.to / w.cols)) * w.unit);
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

/** Average height of a visual row, from what is drawn. @param {Win} w */
function measure(w) {
  const d = drawn(w);
  const first = d[0];
  const last = d.at(-1);
  if (!first || !last) return;
  // The gap after the last drawn row belongs to it as well (grid gap, or the cards' margin on a phone).
  const style = w.asRows ? getComputedStyle(first).marginBottom : getComputedStyle(w.container).rowGap;
  const h = last.getBoundingClientRect().bottom - first.getBoundingClientRect().top + (parseFloat(style) || 0);
  const rows = Math.ceil(w.to / w.cols) - Math.floor(w.from / w.cols);
  if (h > 0 && rows > 0) w.unit = h / rows;
}

/** Visual rows [u0, u1) the band needs, at least FIRST entries; out of view, the nearest end.
 * @param {Win} w */
function wanted(w) {
  const first = drawn(w)[0];
  const origin = first
    ? first.getBoundingClientRect().top - (w.from / w.cols) * w.unit
    : w.container.getBoundingClientRect().top;
  const { lo, hi } = visibleBand(w.container);
  const rows = Math.ceil(w.count / w.cols);
  const least = Math.ceil(FIRST / w.cols);
  const clamp = (/** @type {number} */ u) => Math.min(rows, Math.max(0, u));
  let u0 = clamp(Math.floor((lo - BUFFER - origin) / w.unit));
  let u1 = clamp(Math.ceil((hi + BUFFER - origin) / w.unit));
  if (u1 - u0 < least) {
    if (u0 >= rows - least) {
      u0 = Math.max(0, rows - least);
      u1 = rows;
    } else u1 = Math.min(rows, u0 + least);
  }
  return keepFocus(w, u0, u1);
}

/** The row holding the focus is not taken away under the keyboard. @param {Win} w @param {number} u0 @param {number} u1 */
function keepFocus(w, u0, u1) {
  const focused = document.activeElement?.closest('[data-win]');
  if (!(focused instanceof HTMLElement) || focused.parentElement !== w.container) return { u0, u1 };
  const fu = Math.floor(Number(focused.dataset.win) / w.cols);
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
  if (!active(w) || windowsState.printing || !w.container.getClientRects().length) return;
  const c = columns(w);
  if (c !== w.cols) {
    // Another column count moves every tile: start over from the entry at the top.
    w.cols = c;
    const keep = Math.floor(w.from / c) * c;
    apply(w, keep, Math.min(w.count, keep + FIRST));
  }
  measure(w);
  const { u0, u1 } = wanted(w);
  apply(w, u0 * w.cols, Math.min(w.count, u1 * w.cols));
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
    cols: 1,
    top: null,
    bottom: null,
    before: [],
    observer: typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : null,
  };
  countRows(w);
  if (active(w)) spacers(w);
  const first = active(w) ? Math.min(w.count, FIRST) : w.count;
  insert(w, 0, first, false);
  w.to = first;
  labelTable(w);
  heights(w);
  windowsState.live.add(w);
  // Also when a hidden section (filter, other tab) is shown again: no scroll event announces that.
  w.observer?.observe(w.container);
  schedule();
  return {
    grow: n => grow(w, n),
    showAll: () => showAll(w),
    connected: () => w.container.isConnected,
  };
}

/** More entries arrived (a further server page); they are drawn once they come near. @param {Win} w @param {number} n */
function grow(w, n) {
  w.count = n;
  countRows(w);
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
