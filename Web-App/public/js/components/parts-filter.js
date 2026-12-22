// Color and category filter of the parts tab; both parts lists (from sets, by hand) filter by it.
import { t, tText } from '../../i18n.js';
import { categoryName, colorName } from '../core/foreign-words.js';
import { html } from '../core/escaping.js';
import { api } from '../generic/api.js';
import { byId, setHtml, reportHits, resetButton } from '../generic/dom.js';
import { scopeQuery } from './account-filter.js';
import { manualParts } from './manual-items.js';
import { gallerySets } from '../core/state.js';
import { viewState } from '../core/view-state.js';
import { frameEmpty } from './view-frame.js';

const partsFilterState = viewState(() => ({
  /** @type {import('../../../frontend-types/contract').PartsFilterColor[]} */
  partsColors: [],
  /** @type {import('../../../frontend-types/contract').PartsCategory[]} */
  partsCats: [],
}));
// Category ID (part_cat_id) -> plain name via the loaded partsCats mapping. Without a name a bare ID is
// unknown; an entered name stays, as in the part detail. The name is English data, shown translated.
const categoryLabel = (/** @type {unknown} */ cn, /** @type {string | null | undefined} */ label) =>
  label
    ? categoryName(label)
    : cn == null || cn === '' || /^\d+$/.test(String(cn))
      ? tText('common.unknown')
      : categoryName(String(cn));
/** @param {unknown} cn */
export function catLabel(cn) {
  const c = partsFilterState.partsCats.find(x => String(x.category_name) === String(cn));
  return categoryLabel(cn, c?.label);
}

/** The categories' English names, as the list ordered by category carries them (category_label). */
export function categoryLabels() {
  return [...new Set(partsFilterState.partsCats.map(c => c.label).filter(l => !!l))].map(String);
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

/** The filters behind „Filter“, each with its label, plus the spare-part choice from the bar. */
const CHIP_FIELDS = [
  ['parts-color', 'col.color'],
  ['parts-cat', 'col.category'],
  ['storage-parts', 'detail.storage'],
  ['parts-spare', 'parts.spare_label'],
];

/**
 * The active filters as chips below the bar, each removable, and their number on „Filter“: colour, category
 * and location sit behind the button, so the chips say what narrows the list while the panel is closed.
 */
export function showPartsChips() {
  const active = CHIP_FIELDS.flatMap(([id, key]) => {
    const el = byId(id);
    if (!el?.value) return [];
    // „Rot (5 Sorten)“ in the list, „Rot“ on the chip.
    const text = (el.selectedOptions[0]?.textContent || el.value).replace(/\s*\([^)]*\)$/, '').trim();
    return [{ id, name: `${tText(key)}: ${text}` }];
  });
  const num = byId('parts-filter-number');
  if (num) {
    num.textContent = active.length ? String(active.length) : '';
    num.hidden = !active.length;
  }
  const box = byId('parts-filter-chips');
  if (!box) return;
  box.hidden = !active.length;
  setHtml(
    box,
    active.length
      ? html`${active.map(c => html`<button type="button" class="filter-chip" data-click="clearPartsFilter" data-arg="${c.id}" aria-label="${tText('parts.filter.remove', { name: c.name })}">${c.name}<span aria-hidden="true"> ×</span></button>`)}<button type="button" class="text-button" data-click="resetFilter" data-arg="parts">${tText('common.reset_filter')}</button>`
      : '',
  );
}

/** One chip's ×: the field back to „all“, through its own change handler. @param {string} id */
export function clearPartsFilter(id) {
  const el = byId(id);
  if (!el) return;
  el.value = '';
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

/** Like search and account they apply to both lists, so manual parts contribute their colors too. */
export function drawPartsFilter() {
  const colors = new Map(
    partsFilterState.partsColors.map(c => [
      c.color_name ?? '',
      `${colorName(c.color_name)} (${c.unique_parts} ${t('parts.stat.types')})`,
    ]),
  );
  const categories = new Map(
    partsFilterState.partsCats.map(c => [String(c.category_name), categoryLabel(c.category_name, c.label)]),
  );
  for (const p of manualParts()) {
    if (p.color_name && !colors.has(p.color_name)) colors.set(p.color_name, colorName(p.color_name));
    if (p.category_name != null && p.category_name !== '' && !categories.has(String(p.category_name)))
      categories.set(String(p.category_name), catLabel(p.category_name));
  }
  fillFilter('parts-color', tText('parts.filter.all_colors'), colors, partsFilter.color);
  fillFilter('parts-cat', tText('parts.filter.all_categories'), categories, partsFilter.cat);
}

/**
 * @param {string} id
 * @param {string} all
 * @param {Map<string, string>} entries
 * @param {string | null} selected
 */
function fillFilter(id, all, entries, selected) {
  const el = byId(id);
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
 * One empty state for the whole tab, shown only when neither parts list has entries.
 * @param {boolean} [manualEmpty]
 */
export function reconcilePartsEmpty(manualEmpty) {
  if (manualEmpty !== undefined) partsEmpty.manual = manualEmpty;
  byId('tab-parts')?.classList.remove('collection-empty');
  const box = byId('manual-parts-box');
  // Only visible once the list is loaded and shows something: before, the empty box "manually captured
  // parts" stood above the skeleton.
  if (box) box.hidden = partsEmpty.manual !== false;
  if (partsEmpty.sets !== true) return;
  const main = byId('parts-main');
  if (partsEmpty.manual === false) {
    main.replaceChildren();
    return;
  }
  const q = byId('parts-search')?.value.trim() || '';
  const filtered = !!(partsFilter.color || partsFilter.cat || q || byId('parts-spare')?.value);
  byId('tab-parts')?.classList.toggle('collection-empty', !filtered);
  // As in all lists: "no … yet" without a filter, otherwise "no hits".
  if (filtered) reportHits(q ? tText('common.no_hits', { query: q }) : tText('parts.no_filter_match'));
  frameEmpty(
    main,
    filtered
      ? {
          ico: 'search',
          title: q ? tText('common.no_hits', { query: q }) : tText('parts.no_filter_match'),
          button: resetButton('parts'),
        }
      : {
          ico: 'part',
          title: tText('parts.empty'),
          text: tText(gallerySets.length ? 'parts.hint_import' : 'parts.none_manual_hint'),
          button: { text: tText('parts.add_title'), click: 'openCapture', arg: 'part' },
        },
  );
}
