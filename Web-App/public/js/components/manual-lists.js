// What the tabs ask the server for the lists of parts and figures captured by hand.
import { setPartSearch } from '../core/foreign-words.js';
import { api } from '../generic/api.js';
import { byId } from '../generic/dom.js';
import { addLocationParam, addScopeParam } from './account-filter.js';

/**
 * The account filter and the search text; scopeQuery() alone let the search pass the manual tiles by.
 * @param {string} view name of the scope ('parts' | 'minifigs')
 * @param {string} searchId ID of the filter bar's search field
 */
export function manualQuery(view, searchId) {
  const p = new URLSearchParams();
  addScopeParam(p, view);
  // The location filter exists only for gallery and parts (LOCATION_VIEWS); for 'minifigs' nothing is added.
  addLocationParam(p, view);
  const q = byId(searchId)?.value?.trim();
  if (q && view === 'parts') setPartSearch(p, q);
  else if (q) p.set('search', q);
  const s = p.toString();
  return s ? '?' + s : '';
}

/** The parts per request once the unpaged answer reached the server's limit. */
const REST_PAGE = 500;

/**
 * Every manually captured part of the filter: tiles, sums and the detail need the whole list. The server cuts
 * an unpaged answer (MANUAL_UNPAGED_LIMIT) and names the total; the rest of a larger stock follows page by page.
 */
export async function fetchManualParts() {
  const query = manualQuery('parts', 'parts-search');
  const d = await api('GET', `/v2/parts/manual${query}`);
  if (!d.success) return null;
  const parts = d.parts || [];
  while (parts.length < d.total) {
    const page = Math.floor(parts.length / REST_PAGE) + 1;
    const next = await api('GET', `/v2/parts/manual${query || '?'}&page=${page}&page_size=${REST_PAGE}`);
    if (!next.success || !next.parts?.length) break;
    parts.push(...next.parts);
  }
  return parts;
}
