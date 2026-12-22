// The parts list's state and its drawn part: colour groups, the window over the entries and the position in view.

import { tText } from '../../../i18n.js';
import { html } from '../../core/escaping.js';
import { byId, setHtml } from '../../generic/dom.js';
import { tablesView } from '../../components/manual-items.js';
import { colorGroups, groupHead, observeImages, partsCard, partsTableRow } from '../../components/parts-cards.js';
import { viewState } from '../../core/view-state.js';
import { windowRows } from '../../components/windowed-rows.js';
import { showListPosition } from '../../components/list-position.js';
import { frameLoading } from '../../components/view-frame.js';

/** @typedef {import('../../../../frontend-types/contract').GET_api_v2_parts['parts'][number]} PartRow */
/** @typedef {{ color: string, hex: string | null | undefined, n: number, id: number }} GroupHead */
/** @typedef {{ part: PartRow, head?: undefined } | { head: GroupHead, part?: undefined }} PartsEntry */

export const PARTS_PAGE_SIZE = 100;

/** The server's largest page: a reload that keeps the reader's place fetches what was loaded in few steps. */
export const PARTS_RESTORE_PAGE = 500;

export const partsState = viewState(() => ({
  page: 0, // most recently loaded page (a guest's paging)
  /** The next page's cursor: '' before the first, null after the last. @type {string | null} */
  cursor: /** @type {string | null} */ (''),
  total: 0, // total number of parts according to the server
  shown: 0, // parts already rendered
  loading: false,
  done: false,
  /** The list's entries so far (colour headers and parts), and its drawn part (components/windowed-rows.js).
   * @type {PartsEntry[]} */
  entries: [],
  /** Parts before each entry, for the position «120–180 of 20,000» (heads count no part). @type {number[]} */
  partsBefore: [],
  /** The header of the newest colour group: the next page may continue it. @type {GroupHead | null} */
  lastHead: null,
  /** @type {import('../../components/windowed-rows.js').Windowed | null} */
  window: null,
  /** The first entry in view, kept while scrolling: a reopened tab or a reload returns there. */
  anchor: 0,
  /** The stock changed while the tab was hidden: its next opening loads afresh instead of keeping the list. */
  stale: true,
}));

/**
 * A colour that goes on from the previous page gets no second heading; its count grows instead.
 * @param {HTMLElement} list @param {ReturnType<typeof colorGroups>[number]} g
 */
function appendGroup(list, g) {
  const entries = partsState.entries;
  const last = partsState.lastHead;
  if (last && last.color === g.color) {
    last.n += g.parts.length;
    const drawn = list.querySelector(`.group-hd[data-group="${last.id}"] .group-sub`);
    if (drawn) drawn.textContent = tText('parts.group_types', { n: last.n });
  } else {
    partsState.lastHead = { color: g.color, hex: g.hex, n: g.parts.length, id: entries.length };
    entries.push({ head: partsState.lastHead });
  }
  entries.push(...g.parts.map(part => ({ part })));
}

/**
 * Append a page to the existing display. Grouped by colour, a header joins the entries before its parts;
 * a colour that continues from the last page raises that header's count instead.
 * @param {PartRow[]} parts
 */
export function appendParts(parts) {
  const table = tablesView('parts-view');
  const list = byId('parts-main').querySelector(table ? 'tbody.parts-body' : '.parts-list');
  if (!(list instanceof HTMLElement)) return;
  const entries = partsState.entries;
  const from = entries.length;
  if (table || byId('parts-order').value !== 'color') entries.push(...parts.map(part => ({ part })));
  else for (const g of colorGroups(parts)) appendGroup(list, g);
  countParts(from);
  if (partsState.window?.connected()) partsState.window.grow(entries.length);
  else
    partsState.window = windowRows({
      container: list,
      count: entries.length,
      render: (a, b) =>
        entries.slice(a, b).map(e => (e.head ? groupHead(e.head) : table ? partsTableRow(e.part) : partsCard(e.part))),
      fullWidth: i => !!entries[i]?.head,
      estimate: table ? 70 : 230,
      estimateFull: 60,
      inserted: () => observeImages(list),
      onRange: partsInView,
    });
}

/** Parts before each new entry from `from` on, for partsInView(). @param {number} from */
function countParts(from) {
  const { entries, partsBefore } = partsState;
  let n = from ? (partsBefore[from - 1] ?? 0) + (entries[from - 1]?.part ? 1 : 0) : 0;
  for (let i = from; i < entries.length; i++) {
    partsBefore.push(n);
    if (entries[i]?.part) n++;
  }
}

/** The parts in view as «120–180 of 20,000», counted over the whole list, not the loaded part.
 * @param {number} first @param {number} last entries; last < first: none in view */
function partsInView(first, last) {
  if (!byId('tab-parts')?.classList.contains('active')) return;
  partsState.anchor = Math.max(0, first);
  const before = partsState.partsBefore;
  const a = (before[first] ?? 0) + 1;
  const b = (before[last] ?? 0) + (partsState.entries[last]?.part ? 1 : 0);
  showListPosition('parts-position', a - 1, b - 1, Math.max(partsState.total, partsState.shown));
}

/** Loading hint or final row below the list. */
export function updatePartsSentinel() {
  const s = byId('parts-sentinel');
  if (!s) return;
  if (partsState.done) {
    setHtml(
      s,
      partsState.total
        ? html`<div class="text-medium list-note">${tText('parts.entries', { n: partsState.total })}</div>`
        : '',
    );
  } else {
    frameLoading(s, { class: 'pad-1' });
  }
}
