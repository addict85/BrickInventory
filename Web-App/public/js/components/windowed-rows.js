// Long lists draw only the entries near the visible band; a spacer above and below holds the height of
// the rest, so the scrollbar and the position stay true. Thousands of rows kept tens of thousands of
// nodes alive whether anyone scrolled there or not. Short lists draw everything (in-page search only
// finds drawn rows), and print always gets every entry.
import { insertHtml } from '../generic/dom.js';
import { viewState } from '../core/view-state.js';
import { cappedRows, entriesInBand } from './window-band.js';
import {
  columns,
  cssPx,
  drawn,
  measure,
  offset,
  refit,
  rowAt,
  rowCount,
  rowFrom,
  stepped,
} from './window-rows-geometry.js';
import {
  WINDOW_FROM,
  active,
  countRows,
  coveredTop,
  heights,
  labelTable,
  layout,
  spacers,
  tag,
  visibleBand,
} from './window-rows-parts.js';
import { yieldToMain } from '../core/main-thread.js';
import { background } from '../generic/error-capture.js';

/** Drawn beyond the visible band on each side (px): Tab, arrows and fast scrolling land on rows already there. */
const BUFFER = 900;
/** Entries drawn at least once the buffer is there: Tab, arrows and in-page search find their neighbours. */
const FIRST = 40;
/** Entries drawn before anything can be measured, and at least in the first pass: about a phone screen of
 * rows. Forty there were twice the screen, laid out in the task that also drew the page. */
const FIRST_PASS = 16;
/** Entries a frame adds on each side of what is drawn once the screen is filled: the buffer arrives in
 * short tasks, one per frame, instead of one long task that laid out every tile at once. */
const STEP = FIRST_PASS;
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
 *   rowsOf: (i: number) => number, count: number, from: number, to: number, unit: number,
 *   unitFull: number, cols: number, top: HTMLElement | null, bottom: HTMLElement | null, before: number[],
 *   rowOf: number[], rowStart: number[], fullBefore: number[], observer: ResizeObserver | null,
 *   buffered: boolean, known: number[], tops: number[] | null, estimated: boolean, width: number,
 * }} Win
 * rowOf: the visual row of each entry; rowStart: the first entry of each row (and `count` at the end);
 * fullBefore: full-width rows before each row, which tells whether a row is one.
 * known: the measured height of each row drawn so far, at container width `width`; tops: the offset of each
 * row made from them, null when it has to be summed anew; estimated: whether unit comes from a measurement.
 * buffered: whether the band already reaches BUFFER beyond the screen.
 */
/** @typedef {{ origin: number, lo: number, hi: number, covered: number }} Geometry */
/** @typedef {{ range: [number, number] | null } | { g: Geometry, from: number, to: number, more: boolean }} Plan */
/** @typedef {{ grow: (count: number) => void, connected: () => boolean, scrollToEntry: (i: number) => void, firstInView: () => number }} Windowed */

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
    // Every window reads its geometry before any window draws: a read after another window's rows went in
    // would lay out the whole page once more in the same frame.
    const plans = [...windowsState.live].map(w => /** @type {const} */ ([w, plan(w)]));
    for (const [w, p] of plans) if (p) draw(w, p);
  });
}

if (typeof document !== 'undefined') {
  // Capture: scroll does not bubble, and the list may stand in a box that scrolls itself.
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

/** Where the first row would stand on screen, from the first drawn entry. @param {Win} w */
function originOf(w) {
  const first = drawn(w)[0];
  return first
    ? first.getBoundingClientRect().top - (w.asRows ? 0 : cssPx(first, 'marginTop')) - offset(w, rowFrom(w, w.from))
    : w.container.getBoundingClientRect().top;
}

/** Where row 0 stands and the band the screen shows, read before anything is drawn. @param {Win} w @returns {Geometry} */
function geometry(w) {
  return { origin: originOf(w), ...visibleBand(w.container), covered: coveredTop() };
}

/** Visual rows [u0, u1) the band needs, at least FIRST entries; out of view, the nearest end.
 * @param {Win} w @param {Geometry} g */
function wanted(w, { origin, lo, hi }) {
  const rows = rowCount(w);
  const clamp = (/** @type {number} */ u) => Math.min(rows, Math.max(0, u));
  // The first pass draws the visible band only; the buffer follows in tasks of its own (draw, stepped).
  const buffer = w.buffered ? BUFFER : 0;
  let u0 = clamp(rowAt(w, lo - buffer - origin));
  let u1 = clamp(rowAt(w, hi + buffer - origin) + 1);
  if (hi + buffer - origin < 0) u1 = u0;
  const least = w.buffered ? FIRST : FIRST_PASS;
  while (u1 < rows && (w.rowStart[u1] ?? 0) - (w.rowStart[u0] ?? 0) < least) u1++;
  while (u0 > 0 && (w.rowStart[u1] ?? 0) - (w.rowStart[u0] ?? 0) < least) u0--;
  const band = keepFocus(w, u0, u1);
  return cappedRows(w.rowStart, band.u0, band.u1, rowAt(w, (lo + hi) / 2 - origin), MAX_DRAWN);
}

/** The first and last entry the band shows, from the row offsets (no layout of undrawn rows needed). A row's
 * offsets include the gap below it: a row of tiles that ended behind the bar with only its gap in view
 * counted as the first one, and a list returning to its place brought that row out again.
 * @param {Win} w @param {Geometry} [g] read before the last draw: scroll anchoring keeps the drawn rows in place.
 * @returns {[number, number]} */
function inView(w, g) {
  if (!active(w)) return entriesInBand(drawn(w), visibleBand(w.container));
  const { origin, lo, hi, covered } = g ?? geometry(w);
  const gap = cssPx(w.container, 'rowGap');
  const top = rowAt(w, Math.max(0, Math.max(lo, covered) + gap + 1 - origin));
  const bottom = rowAt(w, Math.max(0, hi - origin - 1));
  const last = Math.min(w.count, w.rowStart[Math.min(rowCount(w), bottom + 1)] ?? 0) - 1;
  return [w.rowStart[top] ?? 0, Math.max(0, last)];
}

/** Scrolls the page so entry i stands at the top of the band, below the sticky header and bar. @param {Win} w @param {number} i */
function scrollToEntry(w, i) {
  const index = Math.max(0, Math.min(w.count - 1, i));
  const el = active(w) ? null : w.container.querySelector(`[data-win="${index}"]`);
  const top = el ? el.getBoundingClientRect().top : originOf(w) + offset(w, rowFrom(w, index));
  window.scrollTo({ top: top + window.scrollY - coveredTop(), behavior: 'instant' });
  if (!active(w)) return;
  update(w);
  // Undrawn rows count with their estimate; once drawn and measured the entry may stand a row off.
  const drawnEl = w.container.querySelector(`[data-win="${index}"]`);
  const off = drawnEl ? drawnEl.getBoundingClientRect().top - coveredTop() : 0;
  if (Math.abs(off) > 1) {
    window.scrollTo({ top: window.scrollY + off, behavior: 'instant' });
    update(w);
  }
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
  const p = plan(w);
  if (p) draw(w, p);
}

/** What the window draws next, from layout read now; null when it has nothing to do. @param {Win} w
 * @returns {Plan | null} */
function plan(w) {
  if (!w.container.isConnected) {
    windowsState.live.delete(w);
    w.observer?.disconnect();
    return null;
  }
  if (windowsState.printing || !w.container.getClientRects().length) return null;
  if (!active(w)) return { range: w.spec.onRange ? inView(w) : null };
  const c = columns(w);
  refit(w, c);
  if (c !== w.cols) {
    // Another column count moves every tile: start over from the row holding the entry at the top. The
    // first pass stays at its size: tiles beyond it wait for the buffered pass like rows do.
    w.cols = c;
    layout(w);
    const keep = w.rowStart[rowFrom(w, w.from)] ?? 0;
    const end = Math.min(w.count, keep + (w.buffered ? FIRST : FIRST_PASS));
    // Unchanged entries need only new spacers, and those come with the draw: written here, the reads
    // below would lay the page out once more.
    if (keep !== w.from || end !== w.to) apply(w, keep, end);
  }
  measure(w);
  const g = geometry(w);
  const { u0, u1, more } = stepped(w, wanted(w, g), g, STEP);
  return { g, from: w.rowStart[u0] ?? 0, to: w.rowStart[u1] ?? 0, more };
}

/** @param {Win} w @param {Plan} p */
function draw(w, p) {
  if ('range' in p) {
    if (p.range) w.spec.onRange?.(...p.range);
    return;
  }
  apply(w, p.from, p.to);
  if (w.spec.onRange) w.spec.onRange(...inView(w, p.g));
  if (p.more) schedule();
  if (!w.buffered) {
    w.buffered = true;
    setTimeout(schedule, 0);
  }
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
    buffered: false,
    known: [],
    tops: null,
    estimated: false,
    width: 0,
  };
  countRows(w);
  layout(w);
  if (active(w)) spacers(w);
  const first = active(w) ? Math.min(w.count, FIRST_PASS) : w.count;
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
    connected: () => w.container.isConnected,
    scrollToEntry: i => scrollToEntry(w, i),
    firstInView: () => inView(w)[0],
  };
}

/**
 * Like windowRows, but a list too short to be windowed starts with its first `step` entries and adds `step`
 * per task: a whole page of cards and their layout in one task kept a phone from answering, and a dialog
 * above them from painting. `done` runs once every entry is drawn.
 * @param {WindowSpec} spec @param {number} step @param {() => void} done @returns {Windowed}
 */
export function windowRowsInSteps(spec, step, done) {
  const total = spec.count;
  let drawn = total >= WINDOW_FROM ? total : Math.min(total, step);
  const handle = windowRows({ ...spec, count: drawn });
  const grow = (/** @type {number} */ n) => {
    drawn = Math.max(drawn, n);
    handle.grow(drawn);
  };
  const rest = async () => {
    while (drawn < total) {
      await yieldToMain();
      if (!handle.connected()) return;
      grow(Math.min(total, drawn + step));
    }
    done();
  };
  background(rest(), 'windowed-rows:steps');
  return { ...handle, grow };
}

/** Home or End in a tile grid (js/core/roving-grid.js): the end the focus goes to is drawn first, or the
 * key would stop at the last drawn tile. @param {Win} w @param {unknown} side */
function edge(w, side) {
  if (!active(w) || windowsState.printing) return;
  const rows = rowCount(w);
  const start = (/** @type {number} */ u) => w.rowStart[u] ?? 0;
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
