// The drawn part of a windowed list: row labels for screen readers, spacers and the visible band.
/** @typedef {import('./windowed-rows.js').Win} Win */
import { drawn, offset, rowAfter, rowCount, rowFrom } from './window-rows-geometry.js';

/** Entries from which a list is windowed. */
export const WINDOW_FROM = 150;

/** @param {Win} w */
export const active = w => w.count >= WINDOW_FROM;

/** The band of the viewport the element can show: every clipping ancestor narrows it. @param {Element} el */
export function visibleBand(el) {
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

/** Where the sticky header and a bar below it end: what lies above is covered, not in view. */
export function coveredTop() {
  let y = document.querySelector('header')?.getBoundingClientRect().bottom ?? 0;
  const nav = document.querySelector('nav')?.getBoundingClientRect();
  if (nav && nav.top <= y + 1 && nav.top < window.innerHeight / 2) y = Math.max(y, nav.bottom);
  return Math.max(0, y);
}

/** Table rows before each entry, for aria-rowindex. @param {Win} w */
export function countRows(w) {
  w.before = [0];
  for (let i = 0; i < w.count; i++) w.before.push((w.before[i] ?? 0) + w.rowsOf(i));
}

/** aria-rowcount and -rowindex: a screen reader names a row's place in the whole table, not in the drawn part.
 * @param {Win} w */
export function labelTable(w) {
  const table = w.table;
  if (!table || !active(w)) return;
  const head = table.tHead?.rows.length ?? 0;
  const body = w.before[w.count] ?? 0;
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
  const before = w.before[Number(r.dataset.win)] ?? 0;
  r.setAttribute('aria-rowindex', String(head + before + Number(r.dataset.winPart || 0) + 1));
}

/** Marks the elements of entries [a, b) from `el` on with their entry. @param {Win} w @param {HTMLElement | null} el @param {number} a @param {number} b */
export function tag(w, el, a, b) {
  for (let i = a; i < b; i++)
    for (let k = 0, n = w.rowsOf(i); k < n && el; k++, el = /** @type {HTMLElement | null} */ (el.nextElementSibling)) {
      el.dataset.win = String(i);
      if (k) el.dataset.winPart = String(k);
      label(w, el);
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
export function spacers(w) {
  if (w.top) return;
  w.top = spacer(w);
  w.bottom = spacer(w);
  w.container.prepend(w.top);
  w.container.append(w.bottom);
}

/** @param {Win} w @param {HTMLElement | null} el @param {number} px */
function height(w, el, px) {
  if (!el) return;
  const target = w.asRows ? el.firstElementChild : el;
  if (!(target instanceof HTMLElement)) return;
  const v = `${Math.max(0, Number(px.toFixed(2)))}px`;
  if (target.style.height !== v) target.style.height = v;
  el.hidden = v === '0px';
}

/** Visual rows as the grid lays them out: a full-width entry takes a row of its own and the tiles after it
 * start a new one (sparse auto-placement never fills the gap before it). @param {Win} w */
export function layout(w) {
  const full = w.asRows ? null : w.spec.fullWidth;
  w.rowOf = [];
  w.rowStart = [];
  w.fullBefore = [0];
  let col = w.cols;
  for (let i = 0; i < w.count; i++) {
    const wide = !!full?.(i);
    if (wide || col >= w.cols) {
      w.rowStart.push(i);
      w.fullBefore.push((w.fullBefore.at(-1) ?? 0) + (wide ? 1 : 0));
      col = wide ? w.cols : 0;
    }
    if (!wide) col++;
    w.rowOf.push(w.rowStart.length - 1);
  }
  w.rowStart.push(w.count);
  w.tops = null;
}

/** @param {Win} w */
export function heights(w) {
  height(w, w.top, offset(w, rowFrom(w, w.from)));
  height(w, w.bottom, offset(w, rowCount(w)) - offset(w, rowAfter(w, w.to)));
}
