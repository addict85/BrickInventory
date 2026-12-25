// One tab stop per grid (480 tiles as stops made the page unusable); arrows follow the visible columns.
import { tText } from '../../i18n.js';

const GRID = '.sgrid, .parts-grid, .parts-list, .man-grid';
const TILE = '.sc, .part-card, .man-tile';
const OPEN = '.tile-open';

/** @param {Element} grid @returns {HTMLElement[]} */
const opensOf = grid => [...grid.querySelectorAll(OPEN)].filter(el => el instanceof HTMLElement);

/** The corner button (delete, add) of a tile, unless it is hidden (offline). @param {Element | null} tile */
function cornerOf(tile) {
  const b = /** @type {HTMLElement | null} */ (tile?.querySelector('.ca > .delbtn') ?? null);
  return b && getComputedStyle(b).display !== 'none' ? b : null;
}

/** @param {Element} grid @param {HTMLElement} open */
function activate(grid, open) {
  for (const b of opensOf(grid)) {
    const on = b === open;
    b.tabIndex = on ? 0 : -1;
    const corner = b.closest(TILE)?.querySelector('.ca > .delbtn');
    if (corner instanceof HTMLElement) corner.tabIndex = on ? 0 : -1;
  }
}

/** A link before the grid to the first stop after it; created as nodes, it carries no markup. @param {Element} grid */
function skipLink(grid) {
  if (grid.previousElementSibling?.classList.contains('skip-list')) return;
  const target = document.createElement('span');
  target.className = 'skip-target';
  target.tabIndex = -1;
  const link = document.createElement('a');
  link.className = 'skip-list';
  link.href = '#';
  link.textContent = tText('a11y.skip_list');
  link.addEventListener('click', ev => {
    ev.preventDefault();
    target.focus();
  });
  grid.before(link);
  grid.after(target);
}

/**
 * After markup went in (js/generic/dom.js): every grid under `root`, or the one `root` lies in, has exactly one
 * tab stop — the tile that had it, else the first.
 * @param {Element} root
 */
export function roveGrids(root) {
  const grids = new Set(root.querySelectorAll(GRID));
  const around = root.closest(GRID);
  if (around) grids.add(around);
  for (const grid of grids) {
    const opens = opensOf(grid);
    if (!opens.length) continue;
    activate(grid, opens.find(b => b.tabIndex === 0) ?? /** @type {HTMLElement} */ (opens[0]));
    skipLink(grid);
  }
}

/**
 * The tile one line up or down: the nearest by its middle on the next line that holds tiles. By position,
 * not by index: a colour header (parts list) starts a new line in the middle of the grid.
 * @param {HTMLElement[]} opens @param {number} i @param {1 | -1} dir
 */
function vertical(opens, i, dir) {
  const box = (/** @type {HTMLElement} */ b) => (b.closest(TILE) ?? b).getBoundingClientRect();
  const here = box(/** @type {HTMLElement} */ (opens[i]));
  const mid = here.left + here.width / 2;
  let line = Infinity;
  let best = i;
  let bestDx = Infinity;
  for (let k = i + dir; k >= 0 && k < opens.length; k += dir) {
    const r = box(/** @type {HTMLElement} */ (opens[k]));
    const dy = (r.top - here.top) * dir;
    if (dy < 1) continue;
    if (dy > line + 1) break;
    line = Math.min(line, dy);
    const dx = Math.abs(r.left + r.width / 2 - mid);
    if (dx < bestDx) {
      best = k;
      bestDx = dx;
    }
  }
  return best;
}

const KEYS = new Set(['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'Home', 'End']);

/** Where the key leads from tile i. @param {string} key @param {HTMLElement[]} opens @param {number} i */
function target(key, opens, i) {
  if (key === 'Home') return 0;
  if (key === 'End') return opens.length - 1;
  if (key === 'ArrowDown' || key === 'ArrowUp') return vertical(opens, i, key === 'ArrowDown' ? 1 : -1);
  return i + (key === 'ArrowRight' ? 1 : -1);
}

/** Moves the tab stop; a step past the edge stays put. Home and End reach the list's true ends: a windowed
 * list (components/windowed-rows.js) draws them first when the event asks.
 * @param {string} key @param {HTMLElement} open @param {Element} grid */
function move(key, open, grid) {
  if (key === 'Home' || key === 'End')
    grid.dispatchEvent(new CustomEvent('bim:grid-edge', { detail: key === 'Home' ? 'first' : 'last' }));
  const opens = opensOf(grid);
  const i = opens.indexOf(open);
  const to = target(key, opens, i);
  const next = opens[to];
  if (!next || to === i) return;
  activate(grid, next);
  next.focus();
}

if (typeof document !== 'undefined') {
  document.addEventListener('keydown', ev => {
    const open = ev.target instanceof HTMLElement ? ev.target.closest(OPEN) : null;
    const grid = open?.closest(GRID);
    // Ctrl+Home and Ctrl+End mean the same here: a tile grid has no row of its own to stay in.
    const edge = (ev.key === 'Home' || ev.key === 'End') && !ev.metaKey;
    if (!(open instanceof HTMLElement) || !grid || ev.altKey || ((ev.ctrlKey || ev.metaKey) && !edge)) return;
    // The key named in aria-keyshortcuts runs the corner button; the undo message names it (js/components/deletion.js).
    if ((ev.key === 'Delete' || ev.key === '+') && open.matches(`[aria-keyshortcuts~="${ev.key}"]`)) {
      const corner = cornerOf(open.closest(TILE));
      if (!corner) return;
      ev.preventDefault();
      if (ev.key === 'Delete') document.dispatchEvent(new CustomEvent('bim:delete-key'));
      corner.click();
      return;
    }
    if (!KEYS.has(ev.key)) return;
    ev.preventDefault();
    move(ev.key, open, grid);
  });
  // Focus by pointer or by Tab from the corner button makes that tile the active one.
  document.addEventListener('focusin', ev => {
    const el = ev.target instanceof HTMLElement ? ev.target : null;
    const grid = el?.closest(GRID);
    const open = el?.closest(TILE)?.querySelector(OPEN);
    if (grid && open instanceof HTMLElement && open.tabIndex !== 0) activate(grid, open);
  });
}
