// The color and category filter of the parts tab: the choices (from the server), the chosen
// values, whether a part fits them, and the tab's empty state. Both parts lists (from sets,
// captured by hand) filter by it.
import { categoryName, colorName, t, tRaw } from '../../i18n.js';
import { html } from '../core/escaping.js';
import { api } from '../generic/api.js';
import { G, setHtml } from '../generic/dom.js';
import { scopeQuery } from './account-filter.js';
import { manualParts } from './manual-items.js';
import { emptyState, reportHits, resetButton } from '../generic/dom.js';
import { gallerySets } from '../core/state.js';
import { viewState } from '../core/view-state.js';

const partsFilterState = viewState(() => ({
  /** @type {import('../../../frontend-types/contract').PartsFilterColor[]} */
  partsColors: [],
  /** @type {import('../../../frontend-types/contract').PartsCategory[]} */
  partsCats: [],
}));
// Category ID (part_cat_id) -> plain name via the loaded partsCats mapping. Without a name a bare ID is
// unknown; an entered name stays, as in the part detail. The name is English data, shown translated.
const katName = (/** @type {unknown} */ cn, /** @type {string | null | undefined} */ label) =>
  label
    ? categoryName(label)
    : cn == null || cn === '' || /^\d+$/.test(String(cn))
      ? tRaw('common.unknown')
      : categoryName(String(cn));
/** @param {unknown} cn */
export function catLabel(cn) {
  const c = partsFilterState.partsCats.find(x => String(x.category_name) === String(cn));
  return katName(cn, c?.label);
}

export async function loadPartsFilters() {
  const [cd, catd] = await Promise.all([
    api('GET', `/v2/parts/colors${scopeQuery('parts')}`),
    api('GET', `/v2/parts/categories${scopeQuery('parts')}`),
  ]);
  partsFilterState.partsColors = cd.colors || [];
  partsFilterState.partsCats = catd.categories || [];
  drawPartsFilter();
}

/**
 * Color and category as select fields in the filter bar. Like search and account they apply to BOTH lists;
 * the manual parts therefore contribute their colors and categories too. Without a choice a field stays
 * hidden.
 */
export function drawPartsFilter() {
  const colors = new Map(
    partsFilterState.partsColors.map(c => [
      c.color_name ?? '',
      `${colorName(c.color_name)} (${c.unique_parts} ${t('parts.stat.types')})`,
    ]),
  );
  const categories = new Map(
    partsFilterState.partsCats.map(c => [String(c.category_name), katName(c.category_name, c.label)]),
  );
  for (const p of manualParts()) {
    if (p.color_name && !colors.has(p.color_name)) colors.set(p.color_name, colorName(p.color_name));
    if (p.category_name != null && p.category_name !== '' && !categories.has(String(p.category_name)))
      categories.set(String(p.category_name), catLabel(p.category_name));
  }
  fillFilter('parts-color', tRaw('parts.filter.all_colors'), colors, partsFilter.color);
  fillFilter('parts-cat', tRaw('parts.filter.all_categories'), categories, partsFilter.cat);
}

/**
 * @param {string} id
 * @param {string} all
 * @param {Map<string, string>} entries
 * @param {string | null} selected
 */
function fillFilter(id, all, entries, selected) {
  const el = G(id);
  if (!el) return;
  // A chosen color stays selectable, even if another filter currently hides it.
  if (selected && !entries.has(selected)) entries.set(selected, selected);
  setHtml(
    el,
    html`${html`<option value="">${all}</option>`}${[...entries].map(([value, text]) => html`<option value="${value}">${text}</option>`)}`,
  );
  el.value = selected || '';
  el.hidden = !entries.size;
}

/**
 * Does a manually captured part match color and category of the filter bar?
 * @param {{ color_name?: string | null, category_name?: unknown }} p
 */
export function partFitsToFilter(p) {
  if (partsFilter.color && p.color_name !== partsFilter.color) return false;
  if (partsFilter.cat && String(p.category_name ?? '') !== String(partsFilter.cat)) return false;
  return true;
}

/** The chosen color and category; null means all. */
export const partsFilter = {
  /** @type {string | null} */
  color: null,
  /** @type {string | null} */
  cat: null,
};

/** Whether each parts list is empty; null while not loaded. One empty state for the tab, and
 * only when both lists are empty. */
export const partsEmpty = {
  /** @type {boolean | null} */
  sets: null,
  /** @type {boolean | null} */
  manual: null,
};

/**
 * One empty state for the whole tab: it only stands there if neither manually captured parts nor parts from
 * sets are visible. An empty parts list disappears silently as long as the other one shows something.
 * @param {boolean} [manualEmpty]
 */
export function reconcilePartsEmpty(manualEmpty) {
  if (manualEmpty !== undefined) partsEmpty.manual = manualEmpty;
  G('tab-parts')?.classList.remove('collection-empty');
  const box = G('manual-parts-box');
  // Only visible once the list is loaded and shows something: before, the empty box "manually captured
  // parts" stood above the skeleton.
  if (box) box.hidden = partsEmpty.manual !== false;
  if (partsEmpty.sets !== true) return;
  const main = G('parts-main');
  if (partsEmpty.manual === false) {
    main.replaceChildren();
    return;
  }
  const q = G('parts-search')?.value.trim() || '';
  const filtered = !!(partsFilter.color || partsFilter.cat || q || G('parts-spare')?.value);
  G('tab-parts')?.classList.toggle('collection-empty', !filtered);
  // As in all lists: "no … yet" without a filter, otherwise "no hits".
  if (filtered) reportHits(q ? tRaw('common.no_hits', { query: q }) : tRaw('parts.no_filter_match'));
  setHtml(
    main,
    filtered
      ? emptyState({
          ico: 'search',
          title: q ? tRaw('common.no_hits', { query: q }) : tRaw('parts.no_filter_match'),
          button: resetButton('parts'),
        })
      : emptyState({
          ico: 'part',
          title: tRaw('parts.empty'),
          text: tRaw(gallerySets.length ? 'parts.hint_import' : 'parts.none_manual_hint'),
          button: { text: tRaw('parts.add_title'), click: 'openCapture', arg: 'part' },
        }),
  );
}
