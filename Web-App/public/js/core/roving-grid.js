// One tab stop per tile grid (collection, catalog, parts, minifigures): with up to 480 tiles every tile
// as its own stop made the page unusable by keyboard. Tab enters at the active tile, the arrow keys follow
// the visible columns, Home/End jump to the ends; the active tile's corner button is the one more stop.
import { tRaw } from '../../i18n.js';

const GRID = '.sgrid, .parts-grid, .man-grid';
const TILE = '.sc, .part-card, .man-tile';
const OPEN = '.tile-open';

/** @param {Element} grid @returns {HTMLElement[]} */
const opensOf = grid => /** @type {HTMLElement[]} */ ([...grid.querySelectorAll(OPEN)]);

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
  link.textContent = tRaw('a11y.skip_list');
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

/** Tiles per row as laid out now: the ones on the first tile's line. @param {HTMLElement[]} opens */
function columns(opens) {
  const tops = opens.map(b => Math.round(b.closest(TILE)?.getBoundingClientRect().top ?? 0));
  const n = tops.filter(t => t === tops[0]).length;
  return Math.max(1, n);
}

const KEYS = new Set(['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'Home', 'End']);

/** Moves the tab stop; a step past the edge stays put. @param {string} key @param {HTMLElement} open @param {Element} grid */
function move(key, open, grid) {
  const opens = opensOf(grid);
  const i = opens.indexOf(open);
  const cols = key === 'ArrowDown' || key === 'ArrowUp' ? columns(opens) : 1;
  const to =
    key === 'Home'
      ? 0
      : key === 'End'
        ? opens.length - 1
        : i + (key === 'ArrowRight' || key === 'ArrowDown' ? cols : -cols);
  const next = opens[to];
  if (!next || to === i) return;
  activate(grid, next);
  next.focus();
}

if (typeof document !== 'undefined') {
  document.addEventListener('keydown', ev => {
    const open = ev.target instanceof HTMLElement ? ev.target.closest(OPEN) : null;
    const grid = open?.closest(GRID);
    if (!(open instanceof HTMLElement) || !grid || ev.altKey || ev.ctrlKey || ev.metaKey) return;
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
