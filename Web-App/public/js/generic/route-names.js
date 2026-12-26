// What an address can name: views, their paths in either language, filter parameters and old aliases.

import { LANG } from '../../i18n.js';
import { PATHS, PATHS_EN } from './route-paths.js';

/** Earlier paths keep working: bookmarks, links in old mails and older apps point there. */
// compat: ui-old-addresses
const ALIASES = { app: 'app', einstellungen: 'settings' };

/** @type {Record<string, string>} */
export const VIEW = {
  ...ALIASES,
  ...Object.fromEntries(Object.entries(PATHS_EN).map(([a, p]) => [p, a])),
  ...Object.fromEntries(Object.entries(PATHS).map(([a, p]) => [p, a])),
};

/** The path the address shows: German slugs for German, the English ones for every other language. @param {string} view */
export const pathFor = view => (LANG === 'de' ? PATHS : PATHS_EN)[view];

export const VIEWS = new Set([
  'profile',
  'vouchers',
  'alerts',
  'locations',
  'household',
  'shares',
  'data',
  'trash',
  'comparison',
  'app',
]);

export const ONLY_ADMIN = new Set(['monitor', 'settings']);

/** Filter fields per view → name of the query parameter. */
/** @type {Record<string, Record<string, string>>} */
export const FILTER = {
  gallery: { gs: 'suche', gtheme: 'thema', gsort: 'sortierung' },
  catalog: {
    'cat-search': 'suche',
    'cat-theme': 'thema',
    'cat-year-from': 'von',
    'cat-year-to': 'bis',
    'cat-sort': 'sortierung',
  },
  wanted: { mks: 'suche', mkcond: 'zustand', mksort: 'sortierung' },
  parts: {
    'parts-search': 'suche',
    'parts-spare': 'ersatz',
    'parts-order': 'ordnung',
    // German on purpose: page addresses users have bookmarked
    'parts-color': 'farbe',
    'parts-cat': 'kategorie',
  },
  minifigs: { 'fig-search': 'suche' },
  // The set the build list opens for (views/partslist/build-list-set.js); the same word in every language.
  partslist: { 'pl-set': 'set' },
};

/** English names of the filter parameters; the German ones stay the internal and the readable ones. */
/** @type {Record<string, string>} */
const PARAMS_EN = {
  suche: 'search',
  thema: 'theme',
  sortierung: 'sort',
  von: 'from',
  bis: 'to',
  zustand: 'condition',
  ersatz: 'spare',
  ordnung: 'order',
  // German on purpose: parameter names users have bookmarked
  farbe: 'colour',
  kategorie: 'category',
};

export const PARAMS_DE = Object.fromEntries(Object.entries(PARAMS_EN).map(([de, en]) => [en, de]));

/** @param {string} name the German name @returns {string} the name in the address */
export const paramFor = name => (LANG === 'de' ? name : (PARAMS_EN[name] ?? name));

export const FILTER_FIELD = new Map(Object.entries(FILTER).flatMap(([a, f]) => Object.keys(f).map(id => [id, a])));

/** The same address in the interface's language: a German link opened in English reads English
 * afterwards, and the other way round; set, subpath and values stay as they are.
 * @param {string} hash */
export function localized(hash) {
  const m = /^#\/([^/?]*)([^?]*)(?:\?(.*))?$/.exec(hash);
  const view = m ? VIEW[decodeURIComponent(m[1] ?? '')] : undefined;
  if (!m || !view || m[1] === 'set') return hash;
  const q = new URLSearchParams();
  for (const [k, v] of new URLSearchParams(m[3] || '')) q.set(paramFor(PARAMS_DE[k] ?? k), v);
  const query = q.toString();
  return `#/${pathFor(view)}${m[2]}${query ? `?${query}` : ''}`;
}

/** The markup's links carry the German paths; in every other language they show the English ones (hover,
 * copied link), as pathFor() does. Both open everywhere, so this only changes what the reader sees.
 * @param {ParentNode | null} root */
export function localizeLinks(root) {
  if (LANG === 'de' || !root) return;
  for (const a of root.querySelectorAll('a[href^="#/"]')) {
    const href = a.getAttribute('href') ?? '';
    const english = localized(href);
    if (english !== href) a.setAttribute('href', english);
  }
}
